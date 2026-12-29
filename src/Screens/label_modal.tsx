import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, LoaderCircle, Package, Printer, Users } from "lucide-react";
import MODAL_BASE from "../Components/modal.base";
import { http_req } from "../http/req";
import "./barcode.modal.css";

import { jsPDF } from "jspdf";

const http = http_req();
const MULTIPLIERS = ["1", "2", "3", "4", "5", "6"];
const LABEL_WIDTH = 2.5; // inches
const LABEL_HEIGHT = 1; // inches

export interface BarcodeProduct {
  PRODUCT_ID: string;
  NAME: string;
}

interface Employee {
  EMPLOYEE_ID: string;
  NAME: string;
}

export interface BarcodeRequest {
  PRODUCT_ID: string;
  PRODUCT_NAME: string;
  NAME: string;
  EMPLOYEE_ID: string;
  QUANTITY: number;
  MULTIPLIER: number;
}

export interface BarcodeResponse {
  error: boolean;
  data?: string[];
  process_des?: string;
  status?: number;
}

interface BarcodeModalProps {
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  refresh: number;
  modal_completion: (visible: boolean) => void;
}

// Use the existing HTTP layer directly. The server's product envelope may
// differ from the activation response, so accept the common array forms.
interface ProductsResponse {
  error?: boolean;
  process_des?: string;
  data?: BarcodeProduct[] | {
    products?: BarcodeProduct[];
    activation_products?: BarcodeProduct[];
    product?: BarcodeProduct[];
    product_info?: BarcodeProduct[];
  };
  products?: BarcodeProduct[];
}

const loadProducts = (): Promise<BarcodeProduct[]> =>
  new Promise((resolve, reject) => {
    void http.getProducts<ProductsResponse | BarcodeProduct[]>((result) => {
      try {
        if (!result || (!Array.isArray(result) && result.error)) {
          throw new Error(!Array.isArray(result) ? result?.process_des || "Unable to load products." : "Unable to load products.");
        }
        const data = Array.isArray(result) ? result : result.data ?? result.products;
        const products = Array.isArray(data) ? data
          : data?.products ?? data?.activation_products ?? data?.product ?? data?.product_info;
        if (!Array.isArray(products)) {
          throw new Error("Unexpected /get_products response. Check the API response shape.");
        }
        if (!products.every(p => p && typeof p.PRODUCT_ID === "string" && typeof p.NAME === "string")) {
          throw new Error("Invalid product records returned by /get_products.");
        }
        resolve(products);
      } catch (error) {
        reject(error);
      }
    }, reject);
  });

const generateBarcodes = (payload: BarcodeRequest): Promise<BarcodeResponse> =>
  new Promise((resolve, reject) => {
    void http.genBarcode<BarcodeResponse>(payload, resolve, reject);
  });

const createLabelPDF = (barcodes: string[]): Blob => {
  if (!barcodes.length) throw new Error("No barcode images returned.");

  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "in",
    format: [LABEL_WIDTH, LABEL_HEIGHT],
    compress: true,
  });

  barcodes.forEach((barcode, index) => {
    if (typeof barcode !== "string" || !barcode.startsWith("iVBORw0KGgo")) {
      throw new Error(`Invalid PNG barcode at label ${index + 1}.`);
    }

    if (index > 0) {
      pdf.addPage([LABEL_WIDTH, LABEL_HEIGHT], "landscape");
    }

    const image = `data:image/png;base64,${barcode}`;
    const dimensions = pdf.getImageProperties(image);
    const scale = Math.min(
      LABEL_WIDTH / dimensions.width,
      LABEL_HEIGHT / dimensions.height,
    );
    const width = dimensions.width * scale;
    const height = dimensions.height * scale;

    pdf.addImage(
      image, "PNG",
      (LABEL_WIDTH - width) / 2,
      (LABEL_HEIGHT - height) / 2,
      width, height,
      `label-${index + 1}`,
    );
  });

  return pdf.output("blob");
};

const openPrintTab = () => {
  const tab = window.open("", "_blank");
  if (tab) {
    tab.opener = null;
    tab.document.title = "Preparing barcode labels";
    tab.document.body.textContent = "Preparing barcode labels...";
  }
  return tab;
};

const showPDF = async (tab: Window, barcodes: string[]) => {
  const blob = createLabelPDF(barcodes);
  if (tab.closed) throw new Error("The PDF tab was closed.");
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

export default function BARCODE_MODAL({
  visible, set_visible, title, refresh, modal_completion,
}: BarcodeModalProps) {
  const [products, setProducts] = useState<BarcodeProduct[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [productId, setProductId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [search, setSearch] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [multiplier, setMultiplier] = useState("1");
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [productError, setProductError] = useState("");
  const [employeeError, setEmployeeError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [completedBarcodes, setCompletedBarcodes] = useState<string[] | null>(null);
  const inFlight = useRef(false);

  const product = products.find(p => p.PRODUCT_ID === productId);
  const employee = employees.find(e => e.EMPLOYEE_ID === employeeId);
  const filteredProducts = products.filter(p =>
    `${p.NAME} ${p.PRODUCT_ID}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const positiveInt = (value: string) => /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value)) && Number(value) > 0;
  const disabled = submitting || unconfirmed || completedBarcodes !== null;
  const canGenerate = !!product && !!employee &&
    positiveInt(quantity) && positiveInt(multiplier) &&
    !loadingProducts && !loadingEmployees && !productError && !employeeError && !disabled;

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoadingProducts(true);
    setProductError("");
    setProducts([]);
    Promise.resolve().then(loadProducts).then(result => {
      if (cancelled) return;
      if (!Array.isArray(result)) throw new Error("Invalid product response.");
      setProducts(result);
    }).catch(error => {
      if (!cancelled) setProductError(error instanceof Error ? error.message : "Unable to load products.");
    }).finally(() => {
      if (!cancelled) setLoadingProducts(false);
    });
    return () => { cancelled = true; };
  }, [visible, refresh]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoadingEmployees(true);
    setEmployeeError("");
    setEmployees([]);
    const fail = () => {
      if (cancelled) return;
      setLoadingEmployees(false);
      setEmployeeError("Unable to load employees.");
    };
    try {
      // This method and response shape are taken from your activation modal.
      const request = http.getEmployees((result) => {
        if (cancelled) return;
        setLoadingEmployees(false);
        if (result.error || !Array.isArray(result.data?.employees)) {
          setEmployeeError(result.process_des || "Unable to load employees.");
          return;
        }
        setEmployees(result.data.employees);
      });
      void Promise.resolve(request);
    } catch {
      fail();
    }
    return () => { cancelled = true; };
  }, [visible, refresh]);

  const reset = () => {
    if (inFlight.current) return;
    setProductId("");
    setEmployeeId("");
    setQuantity("1");
    setMultiplier("1");
    setSearch("");
    setSubmitError("");
    setUnconfirmed(false);
    setCompletedBarcodes(null);
  };

  const generate = async () => {
    if (inFlight.current || !canGenerate || !product || !employee) return;
    const tab = openPrintTab();
    if (!tab) {
      setSubmitError("Allow pop-ups to open printable barcode labels.");
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setSubmitError("");
    let barcodes: string[] | null = null;
    try {
      const result = await generateBarcodes({
        PRODUCT_ID: product.PRODUCT_ID,
        PRODUCT_NAME: product.NAME,
        NAME: employee.NAME,
        EMPLOYEE_ID: employee.EMPLOYEE_ID,
        QUANTITY: Number(quantity),
        MULTIPLIER: Number(multiplier),
      });
      if (result?.error !== false || !Array.isArray(result.data) || !result.data.length) {
        throw new Error(result?.process_des || "No successful barcode response.");
      }
      barcodes = result.data;
      // Retain the response so PDF failures never require generating new IDs.
      setCompletedBarcodes(barcodes);
      await showPDF(tab, barcodes);
    } catch (error) {
      tab.close();
      if (barcodes !== null) {
        setSubmitError("Barcodes generated, but the PDF could not open. Use Open PDF to retry.");
      } else {
        setUnconfirmed(true);
        setSubmitError(`${error instanceof Error ? error.message : "Barcode generation failed."} Verify barcode history before generating again.`);
      }
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const reopenPDF = async () => {
    if (!completedBarcodes || inFlight.current) return;
    const tab = openPrintTab();
    if (!tab) {
      setSubmitError("Allow pop-ups to open the PDF.");
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      await showPDF(tab, completedBarcodes);
    } catch (error) {
      tab.close();
      setSubmitError(error instanceof Error ? error.message : "Unable to open PDF.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const close = () => {
    if (inFlight.current) return;
    if (completedBarcodes !== null) {
      reset();
      modal_completion(false);
    } else {
      reset();
      set_visible(false);
    }
  };

  return (
    <MODAL_BASE visible={visible} title={title}
      set_visible={(value) => { if (!inFlight.current) value ? set_visible(true) : close(); }}
      reset={reset}>
      <div className="barcode-modal">
        {completedBarcodes !== null ? (
          <>
            <section className="activation-intro">
              <h2>Barcodes generated</h2>
              <p>{completedBarcodes.length} label(s) ready to print.</p>
            </section>
            {submitError && <div className="activation-error" role="alert"><AlertCircle size={20} /><span>{submitError}</span></div>}
            <footer className="activation-footer">
              <button type="button" className="activation-cancel" onClick={close} disabled={submitting}>Done</button>
              <button type="button" className="activation-submit" onClick={() => void reopenPDF()} disabled={submitting}>
                <Printer size={19} /> Open PDF
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="activation-grid">
              <section className="activation-panel">
                <div className="activation-panel-header">
                  <div className="activation-panel-icon"><Package size={21} /></div>
                  <div><h3>Products</h3><p>Select a product</p></div>
                  <span className="activation-count">{filteredProducts.length}</span>
                </div>
                <div className="activation-field">
                  <input aria-label="Search products" placeholder="Search products..." value={search}
                    onChange={e => setSearch(e.target.value)} disabled={disabled} />
                </div>
                <div className="activation-list">
                  {loadingProducts ? <div className="activation-empty"><LoaderCircle className="activation-spinner" />Loading products...</div>
                    : filteredProducts.length === 0 ? <div className="activation-empty">No products found.</div>
                    : filteredProducts.map(p => (
                      <button type="button" key={p.PRODUCT_ID} disabled={disabled}
                        aria-pressed={p.PRODUCT_ID === productId}
                        className={`activation-entry ${p.PRODUCT_ID === productId ? "selected" : ""}`}
                        onClick={() => setProductId(p.PRODUCT_ID === productId ? "" : p.PRODUCT_ID)}>
                        <div className="activation-product-icon"><Package size={20} /></div>
                        <div className="activation-product-info"><span className="activation-entry-name">{p.NAME}</span><span className="activation-product-id">ID: {p.PRODUCT_ID}</span></div>
                        <div className="activation-selection">{p.PRODUCT_ID === productId && <Check size={15} />}</div>
                      </button>
                    ))}
                </div>
              </section>
              <section className="activation-panel">
                <div className="activation-panel-header">
                  <div className="activation-panel-icon"><Users size={21} /></div>
                  <div><h3>Employees</h3><p>Select an employee</p></div>
                  <span className="activation-count">{employees.length}</span>
                </div>
                <div className="activation-list">
                  {loadingEmployees ? <div className="activation-empty"><LoaderCircle className="activation-spinner" />Loading employees...</div>
                    : employees.length === 0 ? <div className="activation-empty">No employees found.</div>
                    : employees.map(e => (
                      <button type="button" key={e.EMPLOYEE_ID} disabled={disabled}
                        aria-pressed={e.EMPLOYEE_ID === employeeId}
                        className={`activation-entry ${e.EMPLOYEE_ID === employeeId ? "selected" : ""}`}
                        onClick={() => setEmployeeId(e.EMPLOYEE_ID === employeeId ? "" : e.EMPLOYEE_ID)}>
                        <div className="activation-avatar">{e.NAME.charAt(0).toUpperCase()}</div>
                        <span className="activation-entry-name">{e.NAME}</span>
                        <div className="activation-selection">{e.EMPLOYEE_ID === employeeId && <Check size={15} />}</div>
                      </button>
                    ))}
                </div>
              </section>
            </div>
            <section className="activation-configuration">
              <h3>Label configuration</h3>
              <div className="activation-config-grid">
                <div className="activation-field">
                  <label htmlFor="barcode-quantity">Quantity per label</label>
                  <input id="barcode-quantity" type="number" inputMode="numeric" min="1" step="1"
                    value={quantity} onChange={e => setQuantity(e.target.value)} disabled={disabled} />
                </div>
                <div className="activation-field">
                  <label htmlFor="barcode-multiplier">Multiplier (number of labels)</label>
                  <div className="activation-multipliers" role="group" aria-label="Multiplier presets">
                    {MULTIPLIERS.map(m => <button type="button" key={m}
                      className={`activation-multiplier ${multiplier === m ? "selected" : ""}`}
                      aria-pressed={multiplier === m} disabled={disabled} onClick={() => setMultiplier(m)}>{m}</button>)}
                  </div>
                  <input id="barcode-multiplier" aria-label="Custom multiplier" type="number"
                    inputMode="numeric" min="1" step="1" value={multiplier}
                    onChange={e => setMultiplier(e.target.value)} disabled={disabled} />
                </div>
              </div>
            </section>
            <section className="activation-summary">
              <h3>Label summary</h3>
              <div className="activation-summary-row"><span>Product</span><strong>{product?.NAME || "Not selected"}</strong></div>
              <div className="activation-summary-row"><span>Employee</span><strong>{employee?.NAME || "Not selected"}</strong></div>
              <div className="activation-summary-row"><span>Quantity per label</span><strong>{quantity || "—"}</strong></div>
              <div className="activation-summary-row"><span>Requested labels</span><strong>{multiplier || "—"}</strong></div>
            </section>
            {(submitError || productError || employeeError) && (
              <div className="activation-error" role="alert"><AlertCircle size={20} /><span>{submitError || productError || employeeError}</span></div>
            )}
            <footer className="activation-footer">
              <button type="button" className="activation-cancel" onClick={close} disabled={submitting}>Cancel</button>
              <button type="button" className="activation-submit" disabled={!canGenerate} onClick={() => void generate()}>
                {submitting ? <LoaderCircle size={19} className="activation-spinner" /> : <Printer size={19} />}
                {submitting ? "Generating..." : "Generate Barcodes"}
              </button>
            </footer>
          </>
        )}
      </div>
    </MODAL_BASE>
  );
}
