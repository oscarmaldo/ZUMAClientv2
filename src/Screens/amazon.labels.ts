import { PDFDocument } from "pdf-lib";
import type { AmazonProduct } from "../http/req";

// Protect the service and the tablet from accidental massive print jobs.
export const MAX_LABELS_PER_JOB = 1000;

type RecordValue = Record<string, unknown>;

const asRecord = (value: unknown): RecordValue | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : null;

const textValue = (value: unknown): string =>
  typeof value === "string" ? value : "";

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : "An unexpected error occurred.";

const checkResponse = (response: unknown) => {
  const root = asRecord(response);
  const inner = asRecord(root?.data);
  const failed = (item: RecordValue | null) =>
    item !== null &&
    (item.valid === false ||
      item.error === true ||
      item.success === false ||
      item.status === false ||
      item.status === "error" ||
      item.status === "failed" ||
      (typeof item.status === "number" && item.status >= 400));

  if (response === false || failed(root) || failed(inner)) {
    throw new Error(
      textValue(inner?.message) ||
      textValue(root?.message) ||
      textValue(root?.process_des) ||
      "The Amazon service could not complete the operation.",
    );
  }
};

// The actual Amazon controller confirms mutations with { valid, message }.
export const confirmMutation = (response: unknown): string => {
  checkResponse(response);
  const root = asRecord(response);
  const inner = asRecord(root?.data);
  const result = inner?.valid === true ? inner : root;
  if (result?.valid !== true) {
    throw new Error("The server did not confirm the change. Refresh products before retrying.");
  }
  return textValue(result.message) || "Product saved.";
};

// The controller returns [{ id, name, upc }], optionally wrapped by its router.
export const readAmazonProducts = (response: unknown): AmazonProduct[] => {
  checkResponse(response);
  const root = asRecord(response);
  const data = root?.data ?? response;
  const packet = asRecord(data);
  const rows = Array.isArray(data) ? data : packet?.products ?? packet?.amazonProducts;

  if (!Array.isArray(rows)) throw new Error("Unrecognized Amazon product list.");

  const products = rows.map((row, index): AmazonProduct => {
    const item = asRecord(row);
    const id = item?.id;
    const name = item?.name;
    const upc = item?.upc;

    if (
      typeof id !== "string" || !id.trim() ||
      typeof name !== "string" || !name.trim() ||
      typeof upc !== "string" || !upc.trim()
    ) {
      throw new Error(
        `Invalid Amazon product at row ${index + 1}. Expected id, name and a text UPC. UPC must be stored as text to preserve leading zeros.`,
      );
    }
    return { id, name, upc };
  });

  if (new Set(products.map((product) => product.id)).size !== products.length) {
    throw new Error("Duplicate Amazon product IDs received.");
  }
  return products;
};

export const getLabelQuantity = (
  quantity: string,
  multiplier = "1",
): number | null => {
  if (!/^\d+$/.test(quantity) || !/^\d+$/.test(multiplier)) return null;

  const count = Number(quantity);
  const copies = Number(multiplier);
  if (!Number.isSafeInteger(count) || count <= 0 ||
      !Number.isSafeInteger(copies) || copies <= 0) return null;

  const total = count * copies;
  return Number.isSafeInteger(total) && total > 0 && total <= MAX_LABELS_PER_JOB
    ? total
    : null;
};

// Decode an individual PDF, preserving support for existing response formats.
export const readAmazonPDF = (response: unknown): Uint8Array => {
  checkResponse(response);

  const read = (value: unknown): Uint8Array => {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value instanceof Uint8Array) return value;

    if (typeof value === "string") {
      const encoded = value
        .replace(/^data:application\/pdf;base64,/i, "")
        .replace(/\s/g, "");

      try {
        const binary = atob(encoded);
        return Uint8Array.from(binary, (character) => character.charCodeAt(0));
      } catch {
        throw new Error("The Amazon service returned invalid Base64 PDF data.");
      }
    }

    if (Array.isArray(value)) {
      if (value.length && value.every((byte) =>
        typeof byte === "number" && Number.isInteger(byte) && byte >= 0 && byte <= 255,
      )) {
        return Uint8Array.from(value);
      }
      if (value.length === 1) return read(value[0]);

      throw new Error(
        value.length === 0
          ? "The Amazon service returned no PDF."
          : "The server returned separate PDFs instead of one merged document.",
      );
    }

    const item = asRecord(value);
    if (item) {
      checkResponse(item);
      // Node.js Buffer serialized through Express JSON.
      if (item.type === "Buffer" && Array.isArray(item.data)) {
        if (!item.data.every((byte) =>
          typeof byte === "number" && Number.isInteger(byte) && byte >= 0 && byte <= 255,
        )) {
          throw new Error("Invalid serialized PDF buffer.");
        }
        return Uint8Array.from(item.data);
      }

      const buffer =
        item.barcodeBuffer ??
        item.barcodeBuffers ??
        item.mergedPdfBuffer ??
        item.mergedPDF ??
        item.mergedPdf ??
        item.pdfBuffer ??
        item.pdfBuffers ??
        item.pdfs ??
        item.pdf ??
        item.buffer ??
        item.data;

      if (buffer !== undefined && buffer !== null) return read(buffer);
    }

    throw new Error("No PDF buffer found in the Amazon print response.");
  };

  const bytes = read(response);

  // All formats must decode to the original PDF header.
  if (
    bytes.length < 5 ||
    String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-"
  ) {
    throw new Error("The returned barcode buffer is not a PDF.");
  }

  return bytes;
};

// Merge the server's array of individual PDFs into a single print job.
export const mergeAmazonPDFs = async (response: unknown): Promise<Uint8Array> => {
  checkResponse(response);

  const collect = (value: unknown): Uint8Array[] => {
    if (Array.isArray(value)) {
      if (value.length === 0) throw new Error("The Amazon service returned no PDF.");

      // A byte array belongs to one document, not a list of documents.
      if (value.every((byte) => typeof byte === "number")) {
        return [readAmazonPDF(value)];
      }

      return value.flatMap(collect);
    }

    const item = asRecord(value);
    if (item) {
      checkResponse(item);
      if (item.type === "Buffer") return [readAmazonPDF(item)];

      const nested =
        item.barcodeBuffer ??
        item.barcodeBuffers ??
        item.mergedPdfBuffer ??
        item.mergedPDF ??
        item.mergedPdf ??
        item.pdfBuffer ??
        item.pdfBuffers ??
        item.pdfs ??
        item.pdf ??
        item.buffer ??
        item.data;

      if (nested !== undefined && nested !== null) return collect(nested);
    }

    return [readAmazonPDF(value)];
  };

  const buffers = collect(response);

  // Already a complete PDF: keep the original bytes.
  if (buffers.length === 1) return buffers[0];

  const merged = await PDFDocument.create();

  for (const bytes of buffers) {
    const document = await PDFDocument.load(bytes);
    const pages = await merged.copyPages(document, document.getPageIndices());
    for (const page of pages) {
      merged.addPage(page);
    }
  }

  if (merged.getPageCount() === 0) {
    throw new Error("The Amazon service returned no label pages.");
  }

  return merged.save();
};

// Call during a button click, before the asynchronous request (important on iPad).
export const reservePrintTab = (): Window => {
  const tab = window.open("", "_blank");
  if (!tab) throw new Error("Allow pop-ups to open the Amazon label PDF.");
  tab.opener = null;
  tab.document.title = "Preparing Amazon labels";
  tab.document.body.textContent = "Preparing your Amazon labels...";
  return tab;
};

export const openLabelPDF = (tab: Window, bytes: Uint8Array): void => {
  if (tab.closed) throw new Error("The print tab was closed.");

  // Copy into an ArrayBuffer for compatibility with newer TypeScript DOM types.
  const blob = new Blob([new Uint8Array(bytes).buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);

  try {
    tab.location.replace(url);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }

  const cleanup = window.setInterval(() => {
    if (tab.closed) {
      URL.revokeObjectURL(url);
      window.clearInterval(cleanup);
    }
  }, 2000);
};
