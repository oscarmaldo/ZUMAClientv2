import { useEffect, useRef, useState } from "react";
import {
  Barcode,
  Check,
  LoaderCircle,
  Package,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";

import MODAL_BASE from "../Components/modal.base";
import { http_req } from "../http/req";
import type { AmazonPrintData, AmazonProduct, AmazonUPCData } from "../http/req";
import {
  confirmMutation,
  errorText,
  getLabelQuantity,
  MAX_LABELS_PER_JOB,
  openLabelPDF,
  readAmazonPDF,
  readAmazonProducts,
  reservePrintTab,
} from "./amazon.labels.ts";
import "./amazon.print.css";

const http = http_req();

type Product = AmazonProduct;

type AmazonModalProps = {
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  refresh: number;
  modal_completion: (visible: boolean) => void;
};

type EditorMode = "add" | "edit";
type BusyMode = "save" | "delete" | "print";
const emptyProduct: Product = { id: "", name: "", upc: "" };

export default function AMAZON_MODAL({
  visible,
  set_visible,
  title,
  refresh,
  modal_completion,
}: AmazonModalProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [multiplier, setMultiplier] = useState("1");

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<BusyMode | null>(null);
  const requestLock = useRef(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const [editor, setEditor] = useState<EditorMode | null>(null);
  const [draft, setDraft] = useState<Product>(emptyProduct);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [readyPDF, setReadyPDF] = useState<Uint8Array | null>(null);

  const selected = products.find((product) => product.id === selectedId);
  const query = search.trim().toLowerCase();
  const filtered = products.filter((product) =>
    [product.name, product.id, product.upc].some((value) =>
      value.toLowerCase().includes(query),
    ),
  );

  const disabled = busy !== null || loading || editor !== null || deleteTarget !== null;
  const totalLabels = getLabelQuantity(quantity, multiplier);
  const canPrint = Boolean(selected?.upc) &&
    !disabled && !loadError && !readyPDF && totalLabels !== null;

  const reset = () => {
    if (requestLock.current) return;
    setSelectedId(null);
    setSearch("");
    setQuantity("1");
    setMultiplier("1");
    setEditor(null);
    setDraft(emptyProduct);
    setDeleteTarget(null);
    setReadyPDF(null);
    setActionError("");
    setNotice("");
  };

  const close = () => {
    if (requestLock.current) return;
    reset();
    set_visible(false);
  };

  const reload = () => setLoadVersion((value) => value + 1);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    setLoadError("");

    void http.getAmazonProducts(
      (response) => {
        if (cancelled) return;
        console.log("[AMAZON PRODUCTS RESPONSE]", response);
        try {
          const rows = readAmazonProducts(response);
          setProducts(rows);
          setSelectedId((previous) =>
            rows.some((item) => item.id === previous) ? previous : null,
          );
        } catch (error) {
          setProducts([]);
          setSelectedId(null);
          setLoadError(errorText(error));
        } finally {
          setLoading(false);
        }
      },
      (error) => {
        if (cancelled) return;
        setProducts([]);
        setSelectedId(null);
        setLoadError(errorText(error));
        setLoading(false);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [visible, refresh, loadVersion]);

  const begin = (mode: BusyMode): boolean => {
    if (requestLock.current) return false;
    requestLock.current = true;
    setBusy(mode);
    setActionError("");
    setNotice("");
    return true;
  };

  const finish = () => {
    requestLock.current = false;
    setBusy(null);
  };

  const fail = (error: unknown) => {
    setActionError(errorText(error));
    finish();
  };

  const startAdd = () => {
    setActionError("");
    setDraft(emptyProduct);
    setEditor("add");
  };

  const startEdit = (product: Product) => {
    setActionError("");
    setDraft({ ...product });
    setEditor("edit");
  };

  const save = () => {
    if (!editor || busy || !draft.name.trim() || !draft.upc.trim()) return;
    if (editor === "edit" && !draft.id) return;
    if (!begin("save")) return;

    const data: AmazonUPCData = {
      name: draft.name.trim(),
      upc: draft.upc.trim(),
    };

    const onSuccess = (response: unknown) => {
      console.log("[AMAZON PRODUCT SAVE RESPONSE]", response);
      try {
        const message = confirmMutation(response);
        setEditor(null);
        setNotice(message);
        // The backend generates the ID when adding a product.
        setSelectedId(editor === "edit" ? draft.id : null);
        reload();
        finish();
      } catch (error) {
        fail(error);
      }
    };

    const onFailure = (error: unknown) => {
      fail(error);
      reload();
    };

    if (editor === "add") {
      void http.addUPC(data, onSuccess, onFailure);
    } else {
      void http.editUPC({ ...data, id: draft.id }, onSuccess, onFailure);
    }
  };

  const remove = () => {
    if (!deleteTarget || busy || !begin("delete")) return;
    const product = deleteTarget;

    void http.deleteUPC(
      { id: product.id },
      (response) => {
        console.log("[AMAZON PRODUCT DELETE RESPONSE]", response);
        try {
          const message = confirmMutation(response);
          setDeleteTarget(null);
          setSelectedId((previous) => previous === product.id ? null : previous);
          setNotice(message);
          reload();
          finish();
        } catch (error) {
          fail(error);
        }
      },
      (error) => {
        fail(error);
        reload();
      },
    );
  };

  const print = () => {
    if (!selected || !canPrint || totalLabels === null || requestLock.current) return;

    // Reserve the tab during the user gesture for Safari/iPad support.
    let tab: Window;
    try {
      tab = reservePrintTab();
    } catch (error) {
      setActionError(errorText(error));
      return;
    }

    if (!begin("print")) {
      tab.close();
      return;
    }

    const payload: AmazonPrintData = {
      product: { name: selected.name, upc: selected.upc },
      quantity: totalLabels,
    };

    console.log("[AMAZON PRINT REQUEST]", payload);

    void http.printAmazonLabel(payload, (response) => {
      console.log("[AMAZON PRINT RESPONSE]", response);
      let pdf: Uint8Array;
      try {
        pdf = readAmazonPDF(response);
      } catch (error) {
        tab.close();
        fail(error);
        return;
      }

      // Keep the exact server PDF if the browser tab was closed or blocked.
      setReadyPDF(pdf);
      try {
        openLabelPDF(tab, pdf);
      } catch (error) {
        tab.close();
        fail(error);
        return;
      }
      finish();
      reset();
      modal_completion(false);
    }, (error) => {
      tab.close();
      fail(error);
    });
  };

  const reopenPDF = () => {
    if (!readyPDF || requestLock.current) return;
    let tab: Window | undefined;
    try {
      tab = reservePrintTab();
      if (!begin("print")) {
        tab.close();
        return;
      }
      openLabelPDF(tab, readyPDF);
      finish();
      reset();
      modal_completion(false);
    } catch (error) {
      tab?.close();
      fail(error);
    }
  };

  return (
    <MODAL_BASE
      visible={visible}
      set_visible={(value) => {
        if (!requestLock.current) {
          if (!value) close();
          else set_visible(value);
        }
      }}
      title={title}
      reset={reset}
    >
      <div className="amazon-modal">
        <header className="amazon-intro">
          <div>
            <h2>Amazon labels</h2>
            <p>Manage products and prepare UPC labels for printing.</p>
          </div>
          <button type="button" className="amazon-primary" disabled={!!busy || !!editor || !!deleteTarget || !!readyPDF || loading} onClick={startAdd}>
            <Plus size={18} /> Add product
          </button>
        </header>

        {readyPDF ? (
          <section className="amazon-panel amazon-finished">
            <Check size={28} />
            <h3>Label PDF received</h3>
            <p>Open the server PDF without generating the labels again.</p>
            {actionError && <div className="amazon-error" role="alert">{actionError}</div>}
            <button type="button" className="amazon-primary" disabled={!!busy} onClick={reopenPDF}>
              <Printer size={18} /> Open label PDF
            </button>
            <button type="button" className="amazon-secondary" disabled={!!busy} onClick={close}>Close</button>
          </section>
        ) : (
          <>
            <div className="amazon-grid">
              <section className="amazon-panel">
                <div className="amazon-panel-heading">
                  <div>
                    <h3>Products</h3>
                    <span>{filtered.length} of {products.length} products</span>
                  </div>
                  <button className="amazon-icon-button" type="button" aria-label="Refresh products" disabled={disabled} onClick={reload}>
                    <RefreshCw size={18} />
                  </button>
                </div>
                <div className="amazon-search">
                  <Search size={18} />
                  <input aria-label="Search products" placeholder="Search by name, ID or UPC" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>

                <div className="amazon-list" aria-busy={loading}>
                  {loading ? (
                    <div className="amazon-empty"><LoaderCircle className="amazon-spinner" size={23} /> Loading products...</div>
                  ) : loadError ? (
                    <div className="amazon-empty">Could not load products.</div>
                  ) : filtered.length === 0 ? (
                    <div className="amazon-empty"><Package size={25} /> No products found.</div>
                  ) : filtered.map((product) => (
                    <div className={`amazon-product ${selectedId === product.id ? "selected" : ""}`} key={product.id}>
                      <button type="button" className="amazon-product-select" aria-pressed={selectedId === product.id} disabled={disabled} onClick={() => setSelectedId(product.id)}>
                        <Barcode size={22} className="amazon-product-icon" />
                        <span className="amazon-product-copy">
                          <strong>{product.name}</strong>
                          <small>{product.upc || "UPC not assigned"}</small>
                          <small>ID: {product.id}</small>
                        </span>
                        {selectedId === product.id && <Check size={18} />}
                      </button>
                      <button type="button" className="amazon-icon-button" aria-label={`Edit ${product.name}`} disabled={disabled} onClick={() => startEdit(product)}><Pencil size={16} /></button>
                      <button type="button" className="amazon-icon-button amazon-remove" aria-label={`Remove product ${product.name}`} disabled={disabled} onClick={() => { setActionError(""); setDeleteTarget(product); }}><Trash2 size={16} /></button>
                    </div>
                  ))}
                </div>
              </section>

              <section className="amazon-panel amazon-config">
                <div className="amazon-panel-heading">
                  <div><h3>Print configuration</h3><span>Rollo · 2 × 1 inch (server default)</span></div>
                  <Printer size={22} />
                </div>
                <div className="amazon-selected">
                  <span>Selected product</span>
                  <strong>{selected?.name ?? "Select a product"}</strong>
                  {selected && <small>{selected.upc || "Assign a UPC before printing"}</small>}
                </div>
                <label className="amazon-field">
                  Quantity
                  <input type="number" inputMode="numeric" min={1} step={1} value={quantity} disabled={disabled} onChange={(event) => setQuantity(event.target.value)} />
                </label>
                <label className="amazon-field">
                  Multiplier
                  <input type="number" inputMode="numeric" min={1} step={1} value={multiplier} disabled={disabled} onChange={(event) => setMultiplier(event.target.value)} />
                </label>
                <div className="amazon-preset" aria-label="Multiplier presets">
                  {[1, 2, 3, 4, 5, 6].map((value) => (
                    <button type="button" aria-pressed={multiplier === String(value)} className={multiplier === String(value) ? "selected" : ""} disabled={disabled} onClick={() => setMultiplier(String(value))} key={value}>{value}</button>
                  ))}
                </div>
                <div className="amazon-selected">
                  <span>Total labels</span>
                  <strong>{totalLabels === null ? "—" : totalLabels}</strong>
                </div>
                <p className="amazon-hint">Quantity × multiplier. Up to {MAX_LABELS_PER_JOB} labels per print job.</p>
              </section>
            </div>

            {editor && (
              <section className="amazon-panel amazon-editor">
                <div className="amazon-panel-heading">
                  <div><h3>{editor === "add" ? "Add product" : "Edit product"}</h3><span>Amazon catalog only</span></div>
                </div>
                <form onSubmit={(event) => { event.preventDefault(); save(); }}>
                  <div className="amazon-editor-grid">
                    <label className="amazon-field">Product name<input required value={draft.name} disabled={!!busy} onChange={(event) => setDraft((previous) => ({ ...previous, name: event.target.value }))} /></label>
                    <label className="amazon-field">UPC<input required type="text" inputMode="numeric" autoCapitalize="off" autoCorrect="off" value={draft.upc} disabled={!!busy} onChange={(event) => setDraft((previous) => ({ ...previous, upc: event.target.value }))} /></label>
                  </div>
                  <div className="amazon-editor-actions">
                    <button type="button" className="amazon-secondary" disabled={!!busy} onClick={() => { setEditor(null); setActionError(""); }}>Cancel</button>
                    <button type="submit" className="amazon-primary" disabled={!!busy || !draft.name.trim() || !draft.upc.trim()}>
                      {busy === "save" ? <LoaderCircle size={17} className="amazon-spinner" /> : <Check size={17} />}
                      Save product
                    </button>
                  </div>
                </form>
              </section>
            )}

            {deleteTarget && (
              <section className="amazon-panel amazon-confirm" role="alert">
                <h3>Delete Amazon product?</h3>
                <p>Remove the Amazon catalog entry for <strong>{deleteTarget.name}</strong> ({deleteTarget.upc}).</p>
                <div className="amazon-editor-actions">
                  <button type="button" className="amazon-secondary" disabled={!!busy} onClick={() => setDeleteTarget(null)}>Cancel</button>
                  <button type="button" className="amazon-danger" disabled={!!busy} onClick={remove}>
                    {busy === "delete" ? <LoaderCircle size={17} className="amazon-spinner" /> : <Trash2 size={17} />} Delete product
                  </button>
                </div>
              </section>
            )}

            {(actionError || loadError) && <div role="alert" className="amazon-error">{actionError || loadError}</div>}
            {notice && <div role="status" className="amazon-notice">{notice}</div>}

            <footer className="amazon-footer">
              <span>{selected ? selected.name : "Choose a product to print"}</span>
              <button type="button" className="amazon-secondary" disabled={!!busy} onClick={close}>Cancel</button>
              <button type="button" className="amazon-primary" disabled={!canPrint} onClick={print}>
                {busy === "print" ? <LoaderCircle size={18} className="amazon-spinner" /> : <Printer size={18} />}
                {busy === "print" ? "Preparing labels..." : totalLabels === null ? "Print labels" : `Print ${totalLabels} label${totalLabels === 1 ? "" : "s"}`}
              </button>
            </footer>
          </>
        )}
      </div>
    </MODAL_BASE>
  );
}
