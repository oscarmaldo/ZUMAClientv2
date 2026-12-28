import { useEffect, useRef, useState } from "react";
import { jsPDF } from "jspdf";
import {
  Users,
  Package,
  Check,
  Droplets,
  Pill,
  AlertCircle,
  LoaderCircle,
} from "lucide-react";

import MODAL_BASE from "../Components/modal.base";
import { http_req } from "../http/req";

import "./activation.modal.css";

const http = http_req();

const MULTIPLIERS = ["1", "2", "3", "4", "5", "6"];

// Rollo label stock: 2.5 inches wide by 1 inch high.
const LABEL_WIDTH = 2.5;
const LABEL_HEIGHT = 1;

// Open a single PDF in the browser's native viewer, one image per page.
const showBarcodeTab = (tab: Window, barcodes: string[]) => {
  if (tab.closed) return false;

  if (barcodes.length === 0) {
    tab.document.title = "Activation labels";
    tab.document.body.textContent =
      "Inventory activated, but no barcode images were returned.";
    return true;
  }

  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "in",
    format: [LABEL_WIDTH, LABEL_HEIGHT],
    compress: true,
  });

  barcodes.forEach((barcode, index) => {
    if (!barcode.startsWith("iVBORw0KGgo")) {
      throw new Error(`Invalid PNG barcode at label ${index + 1}.`);
    }

    if (index > 0) {
      pdf.addPage([LABEL_WIDTH, LABEL_HEIGHT], "landscape");
    }

    const image = `data:image/png;base64,${barcode}`;
    const dimensions = pdf.getImageProperties(image);

    // Fit without distortion, preserving the QR code's aspect ratio.
    const scale = Math.min(
      LABEL_WIDTH / dimensions.width,
      LABEL_HEIGHT / dimensions.height,
    );
    const width = dimensions.width * scale;
    const height = dimensions.height * scale;

    pdf.addImage(
      image,
      "PNG",
      (LABEL_WIDTH - width) / 2,
      (LABEL_HEIGHT - height) / 2,
      width,
      height,
      `label-${index + 1}`,
    );
  });

  const url = URL.createObjectURL(pdf.output("blob"));

  try {
    tab.location.replace(url);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }

  // Keep the object URL alive while the separate PDF tab is open.
  const cleanup = window.setInterval(() => {
    if (tab.closed) {
      URL.revokeObjectURL(url);
      window.clearInterval(cleanup);
    }
  }, 2000);

  return true;
};

interface Employee {
  EMPLOYEE_ID: string;
  NAME: string;
}

interface Product {
  PRODUCT_ID: string;
  NAME: string;
  ACTIVATION_TOKEN: string;
}

type ActivationMode = "activation" | "activation-release";

interface ActivationResponse {
  error: boolean;
  process_des?: string;
  data?: {
    status?: boolean | string;
    message?: string;
    barcodeBuffer?: unknown;
    releaseStatus?: boolean;
  };
}

interface ActivationModalProps {
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  refresh: number;
  modal_completion: (visible: boolean) => void;
}

export default function ACTIVATION_MODAL({
  visible,
  set_visible,
  title,
  refresh,
  modal_completion,
}: ActivationModalProps) {
  // Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  // Selection
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(
    null,
  );

  const [selectedProductId, setSelectedProductId] = useState<string | null>(
    null,
  );

  // Configuration
  const [type, setType] = useState(true);
  const [amount, setAmount] = useState("0");
  const [multiplier, setMultiplier] = useState("1");

  // Process state
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [pendingMode, setPendingMode] = useState<ActivationMode | null>(null);
  const submitting = pendingMode !== null;
  const requestInFlight = useRef(false);
  const [transactionUnconfirmed, setTransactionUnconfirmed] = useState(false);
  const [completedBarcodes, setCompletedBarcodes] = useState<string[] | null>(null);

  const [employeeError, setEmployeeError] = useState("");
  const [productError, setProductError] = useState("");
  const [submitError, setSubmitError] = useState("");

  // Derived selection
  const selectedEmployee = employees.find(
    (item) => item.EMPLOYEE_ID === selectedEmployeeId,
  );

  const selectedProduct = products.find(
    (item) => item.PRODUCT_ID === selectedProductId,
  );

  const loading = loadingEmployees || loadingProducts;

  const error = submitError || employeeError || productError;

  // Independent validation
  const validQuantity =
    Number.isSafeInteger(Number(amount)) && Number(amount) > 0;

  const validMultiplier = MULTIPLIERS.includes(multiplier);

  const canActivate =
    Boolean(selectedEmployee) &&
    Boolean(selectedProduct) &&
    validQuantity &&
    validMultiplier &&
    !loading &&
    !submitting &&
    !transactionUnconfirmed &&
    completedBarcodes === null &&
    !employeeError &&
    !productError;

  // Load employees
  useEffect(() => {
    if (!visible) return;

    let cancelled = false;

    setLoadingEmployees(true);
    setEmployeeError("");

    http.getEmployees((result) => {
      if (cancelled) return;

      setLoadingEmployees(false);

      if (result.error) {
        setEmployeeError(result.process_des || "Unable to load employees.");
        return;
      }

      setEmployees(result.data.employees);
    });

    return () => {
      cancelled = true;
    };
  }, [visible, refresh]);

  // Load products when type changes
  useEffect(() => {
    if (!visible) return;

    let cancelled = false;

    setLoadingProducts(true);
    setProductError("");
    setProducts([]);
    setSelectedProductId(null);

    http.getProduct(type, (result) => {
      console.group("[PRODUCT RETRIEVAL]");

      console.log("Product type:", type ? "Liquid" : "Pills");
      console.log("Full response:", result);
      console.log("Response data:", result.data);

      console.table(result.data?.activation_products ?? []);

      console.log("First product:", result.data?.activation_products?.[0]);

      console.groupEnd();

      if (cancelled) return;

      setLoadingProducts(false);

      if (result.error) {
        setProductError(result.process_des || "Unable to load products.");
        return;
      }

      setProducts(result.data.activation_products);
    });

    return () => {
      cancelled = true;
    };
  }, [visible, refresh, type]);

  // Selection handlers
  const selectEmployee = (id: string) => {
    setSelectedEmployeeId((previous) => (previous === id ? null : id));
  };

  const selectProduct = (id: string) => {
    const product = products.find(
      (item) => item.PRODUCT_ID === id
    );

    console.log("[SELECTED PRODUCT]", product);

    setSelectedProductId((previous) =>
      previous === id ? null : id
    );
  };

  const changeType = (value: boolean) => {
    if (value === type) return;

    setSelectedProductId(null);
    setType(value);
  };

  // Reset modal
  const reset = () => {
    setSelectedEmployeeId(null);
    setSelectedProductId(null);
    setCompletedBarcodes(null);
    setTransactionUnconfirmed(false);

    setType(true);
    setAmount("0");
    setMultiplier("1");

    setEmployeeError("");
    setProductError("");
    setSubmitError("");
  };

  // Submit activation
  const activate = (mode: ActivationMode) => {
    if (requestInFlight.current || !canActivate || !selectedEmployee || !selectedProduct) {
      return;
    }

    if (
      typeof selectedProduct.ACTIVATION_TOKEN !== "string" ||
      !selectedProduct.ACTIVATION_TOKEN.trim()
    ) {
      setSubmitError("The selected product is missing an activation token.");
      return;
    }

    const releaseImmediately = mode === "activation-release";

    // The existing server releases only the first barcode in a transaction.
    if (releaseImmediately && multiplier !== "1") {
      setSubmitError("Activate & Release requires a multiplier of 1.");
      return;
    }

    // Immediate consumption does not need a physical inventory label.
    let printTab: Window | null = null;
    if (!releaseImmediately) {
      printTab = window.open("", "_blank");
      if (!printTab) {
        setSubmitError("Allow pop-ups to open the barcode printing tab.");
        return;
      }
      printTab.opener = null;
      printTab.document.title = "Preparing labels";
      printTab.document.body.textContent = "Activating inventory and preparing labels...";
    }

    requestInFlight.current = true;
    setPendingMode(mode);
    setSubmitError("");

    const request = {
      PRODUCT_ID: selectedProduct.PRODUCT_ID,
      EMPLOYEE_NAME: selectedEmployee.NAME,
      QUANTITY: Number(amount),
      MULTIPLIER: multiplier,
      PRODUCT_NAME: selectedProduct.NAME,
      EMPLOYEE_ID: selectedEmployee.EMPLOYEE_ID,
      SRC: "activation",
      PROCESS_TOKEN: selectedProduct.ACTIVATION_TOKEN,
    };

    console.log("[ACTIVATION REQUEST]", request);

    const submit = releaseImmediately
      ? http.sendActivationAndRelease
      : http.sendActivation;

    void submit<ActivationResponse>(request, (result) => {
      console.log("[ACTIVATION RESPONSE]", result);
      requestInFlight.current = false;
      setPendingMode(null);

      if (
        !result ||
        result.error !== false ||
        !result.data ||
        result.data.status === "error" ||
        result.data.status === false ||
        result.data.releaseStatus === false
      ) {
        printTab?.close();
        if (releaseImmediately) {
          setTransactionUnconfirmed(true);
          setSubmitError(
            (result?.data?.message || result?.process_des || "Unable to confirm activation and release.") +
              " Check transaction history before resubmitting.",
          );
        } else {
          setSubmitError(
            result?.data?.message || result?.process_des || "Unable to activate product.",
          );
        }
        return;
      }

      if (releaseImmediately) {
        // The legacy combined endpoint returns the activation result.
        // It does not independently confirm the reduction result.
        reset();
        modal_completion(false);
        return;
      }

      const rawBarcodes: unknown = result.data?.barcodeBuffer;
      const barcodes: string[] = Array.isArray(rawBarcodes)
        ? rawBarcodes.map((item) =>
            typeof item === "string" ? item : "",
          )
        : [];

      // Save the successful result before opening the preview. If the tab
      // closes or is blocked, the employee can reopen without reactivating.
      setCompletedBarcodes(barcodes);
      try {
        if (printTab && showBarcodeTab(printTab, barcodes)) {
          reset();
          modal_completion(false);
          return;
        }
      } catch (error) {
        console.error("Unable to open barcode preview:", error);
      }
      setSubmitError("Activation succeeded. Reopen the PDF to print.");
    }, () => {
      printTab?.close();
      requestInFlight.current = false;
      setPendingMode(null);
      setTransactionUnconfirmed(true);
      setSubmitError("No confirmed server response. Check transaction history before resubmitting.");
    });
  };

  const reopenBarcodes = () => {
    if (completedBarcodes === null) return;
    const tab = window.open("", "_blank");
    if (!tab) {
      setSubmitError("Allow pop-ups to open the barcode printing tab.");
      return;
    }
    tab.opener = null;
    try {
      if (showBarcodeTab(tab, completedBarcodes)) {
        reset();
        modal_completion(false);
      }
    } catch (error) {
      console.error("Unable to open barcode preview:", error);
      setSubmitError("Activation succeeded, but the label tab could not open.");
    }
  };

  return (
    <MODAL_BASE
      visible={visible}
      set_visible={(value) => {
        if (!submitting) {
          if (!value && completedBarcodes !== null) {
            reset();
            modal_completion(false);
          } else {
            set_visible(value);
          }
        }
      }}
      title={title}
      reset={() => {
        if (!submitting) reset();
      }}
    >
      <div className="activation-modal">
        {completedBarcodes !== null ? (
          <>
            <section className="activation-intro">
              <h2>Inventory activated</h2>
              <p>{completedBarcodes.length} barcode label(s) ready.</p>
            </section>
            {submitError && (
              <div className="activation-error" role="alert">
                <AlertCircle size={20} />
                <span>{submitError}</span>
              </div>
            )}
            <footer className="activation-footer">
              <button
                type="button"
                className="activation-cancel"
                onClick={() => {
                  reset();
                  modal_completion(false);
                }}
              >
                Done
              </button>
              <button
                type="button"
                className="activation-submit"
                onClick={reopenBarcodes}
              >
                Open PDF
              </button>
            </footer>
          </>
        ) : (
          <>
        {/* Introduction */}

        <section className="activation-intro">
          <h2>Activate inventory</h2>

          <p>Select an employee, product and activation amount.</p>
        </section>

        {/* Product type */}

        <section className="activation-type-section">
          <span className="activation-label">Product type</span>

          <div className="activation-segmented">
            <button
              type="button"
              className={type ? "selected" : ""}
              aria-pressed={type}
              disabled={submitting}
              onClick={() => changeType(true)}
            >
              <Droplets size={19} />
              Liquid
            </button>

            <button
              type="button"
              className={!type ? "selected" : ""}
              aria-pressed={!type}
              disabled={submitting}
              onClick={() => changeType(false)}
            >
              <Pill size={19} />
              Pills
            </button>
          </div>
        </section>

        {/* Employee and product selection */}

        <div className="activation-grid">
          {/* Employees */}

          <section className="activation-panel">
            <div className="activation-panel-header">
              <div className="activation-panel-icon">
                <Users size={21} />
              </div>

              <div>
                <h3>Employees</h3>
                <p>Select an employee</p>
              </div>

              <span className="activation-count">{employees.length}</span>
            </div>

            <div className="activation-list">
              {loadingEmployees ? (
                <div className="activation-empty">
                  <LoaderCircle size={24} className="activation-spinner" />
                  Loading employees...
                </div>
              ) : employees.length === 0 ? (
                <div className="activation-empty">No employees found.</div>
              ) : (
                employees.map((employee) => {
                  const selected = selectedEmployeeId === employee.EMPLOYEE_ID;

                  return (
                    <button
                      type="button"
                      key={employee.EMPLOYEE_ID}
                      disabled={submitting}
                      aria-pressed={selected}
                      className={`activation-entry ${
                        selected ? "selected" : ""
                      }`}
                      onClick={() => selectEmployee(employee.EMPLOYEE_ID)}
                    >
                      <div className="activation-avatar">
                        {employee.NAME.charAt(0).toUpperCase()}
                      </div>

                      <span className="activation-entry-name">
                        {employee.NAME}
                      </span>

                      <div className="activation-selection">
                        {selected && <Check size={15} />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Products */}

          <section className="activation-panel">
            <div className="activation-panel-header">
              <div className="activation-panel-icon">
                <Package size={21} />
              </div>

              <div>
                <h3>Products</h3>

                <p>Select a {type ? "liquid" : "pill"} product</p>
              </div>

              <span className="activation-count">{products.length}</span>
            </div>

            <div className="activation-list">
              {loadingProducts ? (
                <div className="activation-empty">
                  <LoaderCircle size={24} className="activation-spinner" />
                  Loading products...
                </div>
              ) : products.length === 0 ? (
                <div className="activation-empty">No products found.</div>
              ) : (
                products.map((product) => {
                  const selected = selectedProductId === product.PRODUCT_ID;

                  return (
                    <button
                      type="button"
                      key={product.PRODUCT_ID}
                      disabled={submitting}
                      aria-pressed={selected}
                      className={`activation-entry ${
                        selected ? "selected" : ""
                      }`}
                      onClick={() => selectProduct(product.PRODUCT_ID)}
                    >
                      <div className="activation-product-icon">
                        {type ? <Droplets size={20} /> : <Pill size={20} />}
                      </div>

                      <div className="activation-product-info">
                        <span className="activation-entry-name">
                          {product.NAME}
                        </span>

                        <span className="activation-product-id">
                          ID: {product.PRODUCT_ID}
                        </span>
                      </div>

                      <div className="activation-selection">
                        {selected && <Check size={15} />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>

        {/* Configuration */}

        <section className="activation-configuration">
          <h3>Activation configuration</h3>

          <div className="activation-config-grid">
            {/* Quantity input */}

            <div className="activation-field">
              <label htmlFor="activation-amount">Quantity</label>

              <input
                id="activation-amount"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={amount}
                placeholder="Enter quantity"
                disabled={submitting}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>

            {/* Multiplier selector */}

            <div className="activation-field">
              <span className="activation-label">Multiplier</span>

              <div
                className="activation-multipliers"
                role="group"
                aria-label="Quantity multiplier"
              >
                {MULTIPLIERS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    disabled={submitting}
                    aria-pressed={multiplier === value}
                    className={`activation-multiplier ${
                      multiplier === value ? "selected" : ""
                    }`}
                    onClick={() => setMultiplier(value)}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Summary */}

        <section className="activation-summary">
          <h3>Activation summary</h3>

          <div className="activation-summary-row">
            <span>Employee</span>

            <strong>{selectedEmployee?.NAME || "Not selected"}</strong>
          </div>
          <div className="activation-summary-row">
            <span>Product</span>

            <strong>{selectedProduct?.NAME || "Not selected"}</strong>
          </div>

          <div className="activation-summary-row">
            <span>Product type</span>
            <strong>{type ? "Liquid" : "Pills"}</strong>
          </div>

          <div className="activation-summary-row">
            <span>Quantity</span>
            <strong>{amount || "0"}</strong>
          </div>

          <div className="activation-summary-row">
            <span>Multiplier</span>
            <strong>{multiplier}</strong>
          </div>
        </section>

        {/* Error feedback */}

        {error && (
          <div className="activation-error" role="alert">
            <AlertCircle size={20} />
            <span>{error}</span>
          </div>
        )}

        {/* Footer */}

        <footer className="activation-footer">
          <span className="activation-footer-message">
            {submitting
              ? "Processing inventory..."
              : transactionUnconfirmed
                ? "Verify the transaction before retrying"
                : canActivate
                  ? multiplier !== "1"
                    ? "Activate & Release requires multiplier 1"
                    : "Ready to activate or use immediately"
                  : "Complete all required selections"}
          </span>

          <button
            type="button"
            className="activation-cancel"
            disabled={submitting}
            onClick={() => {
              reset();
              set_visible(false);
            }}
          >
            Cancel
          </button>

          <button
            type="button"
            className="activation-submit"
            disabled={!canActivate}
            onClick={() => activate("activation")}
          >
            {pendingMode === "activation" ? (
              <LoaderCircle size={19} className="activation-spinner" />
            ) : (
              <Check size={19} />
            )}

            {pendingMode === "activation" ? "Activating..." : "Activate Product"}
          </button>

          <button
            type="button"
            className="activation-submit"
            disabled={!canActivate || multiplier !== "1"}
            onClick={() => activate("activation-release")}
          >
            {pendingMode === "activation-release" ? (
              <LoaderCircle size={19} className="activation-spinner" />
            ) : (
              <Check size={19} />
            )}

            {pendingMode === "activation-release"
              ? "Activating & Releasing..."
              : "Activate & Release"}
          </button>
        </footer>
          </>
        )}
      </div>
    </MODAL_BASE>
  );
}
