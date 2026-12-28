import { useEffect, useRef, useState } from "react";
import { jsPDF } from "jspdf";

import {
  Plus,
  ArrowLeft,
  Building2,
  Package,
  Users,
  Trash2,
  Send,
  Check,
  CheckCircle,
  AlertCircle,
  LoaderCircle,
  PackageOpen,
  Printer,
} from "lucide-react";

import MODAL_BASE from "../Components/modal.base";
import { http_req } from "../http/req";

import "./shipment.modal.css";

const http = http_req();

const LABEL_WIDTH = 2.5;
const LABEL_HEIGHT = 1;

// Shipments use the same 2.5 x 1 inch Rollo label stock as activations.
const openShipmentPdf = (tab: Window, barcodes: string[]) => {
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
      `shipment-label-${index + 1}`,
    );
  });

  const url = URL.createObjectURL(pdf.output("blob"));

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

// The shipment endpoint returns barcodeBuffers (plural).
// Accept either a flat list or nested lists of Base64 PNGs.
const getShipmentBarcodes = (data: unknown): string[] => {
  if (!data || typeof data !== "object" || !("barcodeBuffers" in data)) {
    return [];
  }

  const collect = (value: unknown): string[] => {
    if (Array.isArray(value)) {
      return value.flatMap(collect);
    }
    if (typeof value === "string" && value.startsWith("iVBORw0KGgo")) {
      return [value];
    }
    throw new Error("Invalid shipment barcodeBuffers.");
  };

  if (!Array.isArray(data.barcodeBuffers)) {
    throw new Error("Invalid shipment barcodeBuffers.");
  }
  return collect(data.barcodeBuffers);
};

// Types

interface Company {
  COMPANY_ID: string;
  NAME: string;
}

interface Product {
  PRODUCT_ID: string;
  NAME: string;
  SHIPMENT_TOKEN: string | null;
  TYPE: string | number;
  BarcodeGeneration?: number | boolean | string | null;

  // Retain all additional fields returned by getProductsByCompany.
  [key: string]: unknown;
}

const isShippable = (product: unknown): product is Product => {
  if (!product || typeof product !== "object") return false;
  const item = product as Partial<Product>;
  return (
    typeof item.PRODUCT_ID === "string" &&
    typeof item.NAME === "string" &&
    (typeof item.TYPE === "string" || typeof item.TYPE === "number") &&
    typeof item.SHIPMENT_TOKEN === "string" &&
    item.SHIPMENT_TOKEN.trim().length > 0
  );
};

// Support the direct array returned by getProductsByCompany and common
// wrapped arrays; never substitute products belonging to another company.
const getProductRows = (response: unknown): unknown[] | null => {
  if (Array.isArray(response)) return response;
  if (!response || typeof response !== "object") return null;
  const value = response as Record<string, unknown>;

  return (
    getProductRows(value.data) ??
    getProductRows(value.products) ??
    getProductRows(value.company_products) ??
    getProductRows(value.shipment_products)
  );
};

interface Employee {
  EMPLOYEE_ID: string;
  NAME: string;
}

interface ShipmentItem {
  id: number;
  company: Company;
  product: Product;
  employee: Employee;
  quantity: string;
}

interface ShipmentModalProps {
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  refresh: number;
  modal_completion?: (visible: boolean) => void;
}

type ShipmentView = "queue" | "add";

const validQuantity = (quantity: string) => {
  const value = Number(quantity);

  return Number.isSafeInteger(value) && value > 0;
};

export default function Main_Shipment({
  visible,
  set_visible,
  title,
  refresh,
  modal_completion,
}: ShipmentModalProps) {
  // Modal navigation
  const [view, setView] = useState<ShipmentView>("queue");

  // Shipment queue
  const [shipments, setShipments] = useState<ShipmentItem[]>([]);
  const nextId = useRef(1);
  const submissionLock = useRef(false);

  // API data
  const [companies, setCompanies] = useState<Company[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);

  // Selected entities
  const [selectedCompanyId, setSelectedCompanyId] =
    useState<string | null>(null);

  const [selectedProductId, setSelectedProductId] =
    useState<string | null>(null);

  const [selectedEmployeeId, setSelectedEmployeeId] =
    useState<string | null>(null);

  const [quantity, setQuantity] = useState("1");

  // Process state
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Feedback
  const [companyError, setCompanyError] = useState("");
  const [employeeError, setEmployeeError] = useState("");
  const [productError, setProductError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [success, setSuccess] = useState("");
  const [shipmentBarcodes, setShipmentBarcodes] = useState<string[]>([]);
  const [shipmentHasErrors, setShipmentHasErrors] = useState(false);

  // Derived selections
  const selectedCompany = companies.find(
    (item) => item.COMPANY_ID === selectedCompanyId
  );

  const selectedProduct = products.find(
    (item) => item.PRODUCT_ID === selectedProductId
  );

  const selectedEmployee = employees.find(
    (item) => item.EMPLOYEE_ID === selectedEmployeeId
  );

  const totalUnits = shipments.reduce(
    (total, item) =>
      total + (validQuantity(item.quantity) ? Number(item.quantity) : 0),
    0
  );

  const canAddShipment =
    Boolean(selectedCompany) &&
    Boolean(selectedProduct) &&
    Boolean(selectedEmployee) &&
    isShippable(selectedProduct) &&
    validQuantity(quantity) &&
    !loadingCompanies &&
    !loadingEmployees &&
    !loadingProducts &&
    !companyError &&
    !employeeError &&
    !productError &&
    !submitting;

  const canSubmit =
    shipments.length > 0 &&
    shipments.every((item) =>
      validQuantity(item.quantity) &&
      isShippable(item.product)
    ) &&
    !submitting;

  // Load companies and employees

  useEffect(() => {
    if (!visible) return;

    let cancelled = false;

    setLoadingCompanies(true);
    setLoadingEmployees(true);

    setCompanyError("");
    setEmployeeError("");

    http.getCompanyInfo((result) => {
      if (cancelled) return;

      setLoadingCompanies(false);

      if (result.error) {
        setCompanyError(
          result.process_des || "Unable to load companies."
        );
        return;
      }

      setCompanies(result.data);
    });

    http.getEmployees((result) => {
      if (cancelled) return;

      setLoadingEmployees(false);

      if (result.error) {
        setEmployeeError(
          result.process_des || "Unable to load employees."
        );
        return;
      }

      setEmployees(result.data.employees);
    });

    return () => {
      cancelled = true;
    };
  }, [visible, refresh]);

  // Load products associated with selected company

  useEffect(() => {
    setProducts([]);
    setSelectedProductId(null);
    setProductError("");

    if (!visible || !selectedCompanyId) {
      setLoadingProducts(false);
      return;
    }

    let cancelled = false;

    setLoadingProducts(true);

    http.getProductsByCompany(
      { COMPANY_ID: selectedCompanyId },
      (result) => {
        if (cancelled) return;

        setLoadingProducts(false);

        if (result.error) {
          setProductError(
            result.process_des || "Unable to load products."
          );
          return;
        }

        console.log("[SHIPMENT PRODUCT RESPONSE]", result);
        const rows = getProductRows(result);
        if (!rows) {
          setProductError("Unexpected product response. Check the console.");
          return;
        }

        const eligibleProducts = rows.filter(isShippable);
        console.log(
          "[SHIPMENT ELIGIBLE PRODUCTS]",
          `${eligibleProducts.length} of ${rows.length}`
        );
        console.table(eligibleProducts);
        setProducts(eligibleProducts);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [visible, selectedCompanyId, refresh]);

  // Reset shipment form without clearing queue

  const resetForm = () => {
    setSelectedCompanyId(null);
    setSelectedProductId(null);
    setSelectedEmployeeId(null);

    setProducts([]);
    setQuantity("1");

    setProductError("");
  };

  const reset = () => {
    resetForm();
    setView("queue");

    setSubmitError("");
    setSuccess("");
  };

  // Navigation

  const openAddShipment = () => {
    resetForm();
    setSubmitError("");
    setSuccess("");
    setView("add");
  };

  const returnToQueue = () => {
    resetForm();
    setView("queue");
  };

  // Selection handlers

  const selectCompany = (id: string) => {
    if (id === selectedCompanyId) return;

    setSelectedProductId(null);
    setProducts([]);
    setSelectedCompanyId(id);
  };

  // Add shipment to local queue

  const addShipment = () => {
    if (
      !canAddShipment ||
      !selectedCompany ||
      !selectedProduct ||
      !selectedEmployee
    ) {
      return;
    }

    console.log("[SHIPMENT SELECTED PRODUCT]", selectedProduct);

    const shipment: ShipmentItem = {
      id: nextId.current++,
      company: selectedCompany,
      product: selectedProduct,
      employee: selectedEmployee,
      quantity: quantity,
    };

    setShipments((previous) => [...previous, shipment]);

    returnToQueue();
  };

  // Remove shipment

  const removeShipment = (id: number) => {
    if (submissionLock.current) return;

    setShipments((previous) =>
      previous.filter((item) => item.id !== id)
    );

    setSubmitError("");
  };

  // Update shipment quantity

  const updateQuantity = (id: number, value: string) => {
    if (submissionLock.current) return;

    setShipments((previous) =>
      previous.map((item) =>
        item.id === id
          ? { ...item, quantity: value }
          : item
      )
    );
  };

  const completeShipment = () => {
    reset();
    if (modal_completion) {
      modal_completion(false);
    } else {
      set_visible(false);
    }
  };

  // Submit the entire queue as one array, matching the confirmed API contract.
  const submitShipments = async () => {
    if (!canSubmit || submissionLock.current) return;

    submissionLock.current = true;
    setSubmitting(true);
    setSubmitError("");
    setSuccess("");
    setShipmentHasErrors(false);

    const request = shipments.map((item) => {
      const product = { ...item.product };
      // Shipment quantity determines label count; omit any legacy multiplier.
      delete product.MULTIPLIER;

      return {
        ...product,

        // The confirmed shipment API fields take precedence over product metadata.
        QUANTITY: Number(item.quantity),
        COMPANY_ID: item.company.COMPANY_ID,
        TYPE: String(item.product.TYPE),
        EMPLOYEE_ID: item.employee.EMPLOYEE_ID,
        PRODUCT_ID: item.product.PRODUCT_ID,
        PRODUCT_NAME: item.product.NAME,
        PROCESS_TOKEN: item.product.SHIPMENT_TOKEN,
        BarcodeGeneration: Number(item.product.BarcodeGeneration) === 1,
      };
    });

    console.log("[SHIPMENT REQUEST]", request);

    // Open during the button click so iPad Safari permits the PDF tab.
    // Some shipments return no labels; close the placeholder in that case.
    const printTab = window.open("", "_blank");
    if (printTab) {
      printTab.opener = null;
      printTab.document.title = "Preparing shipment";
      printTab.document.body.textContent = "Processing shipment...";
    }

    let callbackReceived = false;
    let shouldClose = false;
    let pdfOpened = false;

    try {
      await http.submit_shipment(request, (result) => {
        callbackReceived = true;
        console.log("[SHIPMENT RESPONSE]", result);

        if (result.error || result.data?.status !== true) {
          setSubmitError(
            result.process_des || "Unable to confirm shipment. Check the shipment log before retrying."
          );
          return;
        }

        // Confirmed shipment: never send the same queue again just to print.
        setShipments([]);
        setShipmentBarcodes([]);
        setSuccess("Shipments have been submitted successfully.");

        const errorProducts = result.data.errorProducts;
        const hasErrors = Array.isArray(errorProducts) && errorProducts.length > 0;
        setShipmentHasErrors(hasErrors);
        if (hasErrors) {
          console.error("[SHIPMENT ERROR PRODUCTS]", errorProducts);
          setSubmitError(
            "Some products reported errors. Check the shipment log before retrying."
          );
        }

        try {
          const labels = getShipmentBarcodes(result.data);
          setShipmentBarcodes(labels);
          console.log("[SHIPMENT BARCODE COUNT]", labels.length);

          // The confirmed server response may contain an empty label array.
          if (!labels.length) {
            shouldClose = !hasErrors;
            return;
          }

          if (!printTab || printTab.closed) {
            setSubmitError(
              "Shipment submitted. Tap Print labels to reopen the PDF."
            );
            return;
          }

          openShipmentPdf(printTab, labels);
          pdfOpened = true;
          shouldClose = !hasErrors;
        } catch (error) {
          console.error("[SHIPMENT LABEL ERROR]", error);
          setSubmitError(
            "Shipment submitted, but the label PDF could not be created. Check the console."
          );
        }
      });

      // The HTTP wrapper may swallow a transport failure without calling back.
      if (!callbackReceived) {
        setSubmitError(
          "Shipment completion could not be confirmed. Check the shipment log before retrying."
        );
      }
    } catch (error) {
      console.error("[SHIPMENT SUBMISSION ERROR]", error);
      setSubmitError(
        "Shipment completion could not be confirmed. Check the shipment log before retrying."
      );
    } finally {
      if (!pdfOpened && printTab && !printTab.closed) printTab.close();
      submissionLock.current = false;
      setSubmitting(false);
      if (shouldClose) completeShipment();
    }
  };

  // Recovery if the PDF tab was blocked or closed. Never resubmit inventory.
  const printShipmentLabels = () => {
    if (!shipmentBarcodes.length || submissionLock.current) return;

    const tab = window.open("", "_blank");
    if (!tab) {
      setSubmitError("Allow pop-ups to open the shipment label PDF.");
      return;
    }

    tab.opener = null;
    try {
      openShipmentPdf(tab, shipmentBarcodes);
      if (!shipmentHasErrors) completeShipment();
    } catch (error) {
      tab.close();
      console.error("[SHIPMENT PDF ERROR]", error);
      setSubmitError(
        "The shipments are already submitted, but the label PDF could not be created."
      );
    }
  };

  const error =
    view === "queue"
      ? submitError
      : companyError || employeeError || productError;

  return (
    <MODAL_BASE
      visible={visible}
      set_visible={(value) => {
        if (!submissionLock.current) {
          set_visible(value);
        }
      }}
      title={title}
      reset={() => {
        if (!submissionLock.current) {
          reset();
        }
      }}
    >
      <div className="shipment-modal">
        {view === "queue" ? (
          <>
            {/* Shipment queue header */}

            <section className="shipment-intro">
              <div>
                <h2>Shipment queue</h2>
                <p>
                  Prepare and review outgoing inventory.
                </p>
              </div>

              <button
                type="button"
                className="shipment-primary"
                disabled={submitting}
                onClick={openAddShipment}
              >
                <Plus size={19} />
                Add shipment
              </button>
            </section>

            {/* Queue statistics */}

            <section className="shipment-stats">
              <div className="shipment-stat">
                <span>Pending shipments</span>
                <strong>{shipments.length}</strong>
              </div>

              <div className="shipment-stat">
                <span>Total quantity</span>
                <strong>{totalUnits.toLocaleString()}</strong>
              </div>
            </section>

            {/* Shipment queue */}

            <section className="shipment-panel">
              <div className="shipment-panel-header">
                <div className="shipment-panel-icon">
                  <Package size={21} />
                </div>

                <div>
                  <h3>Pending entries</h3>
                  <p>Review shipments before submitting</p>
                </div>

                <span className="shipment-count">
                  {shipments.length}
                </span>
              </div>

              {shipments.length === 0 ? (
                <div className="shipment-empty">
                  <PackageOpen size={48} strokeWidth={1.3} />

                  <h3>No pending shipments</h3>

                  <p>Add a shipment to begin.</p>

                  <button
                    type="button"
                    className="shipment-secondary"
                    onClick={openAddShipment}
                  >
                    <Plus size={17} />
                    Add shipment
                  </button>
                </div>
              ) : (
                <div className="shipment-queue">
                  {shipments.map((item) => (
                    <div
                      className="shipment-queue-entry"
                      key={item.id}
                    >
                      <div className="shipment-queue-icon">
                        <Package size={23} />
                      </div>

                      <div className="shipment-queue-info">
                        <h4>{item.product.NAME}</h4>

                        <span>{item.company.NAME}</span>

                        <small>
                          Employee: {item.employee.NAME}
                        </small>
                      </div>

                      <div className="shipment-quantity-field">
                        <label
                          htmlFor={`shipment-quantity-${item.id}`}
                        >
                          Quantity
                        </label>

                        <input
                          id={`shipment-quantity-${item.id}`}
                          type="number"
                          inputMode="numeric"
                          min="1"
                          step="1"
                          value={item.quantity}
                          disabled={submitting}
                          aria-invalid={
                            !validQuantity(item.quantity)
                          }
                          onChange={(event) =>
                            updateQuantity(
                              item.id,
                              event.target.value
                            )
                          }
                        />
                      </div>

                      <button
                        type="button"
                        className="shipment-remove"
                        disabled={submitting}
                        aria-label={`Remove ${item.product.NAME}`}
                        onClick={() => removeShipment(item.id)}
                      >
                        <Trash2 size={19} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Submission feedback */}

            {success && (
              <div className="shipment-success" role="status">
                <CheckCircle size={21} />
                <span>{success}</span>
              </div>
            )}

            {error && (
              <div className="shipment-error" role="alert">
                <AlertCircle size={21} />
                <span>{error}</span>
              </div>
            )}

            {/* Queue footer */}

            <footer className="shipment-footer">
              <span className="shipment-footer-message">
                {shipments.length} pending shipment
                {shipments.length !== 1 ? "s" : ""}
              </span>

              {shipmentBarcodes.length > 0 && (
                <button
                  type="button"
                  className="shipment-secondary"
                  disabled={submitting}
                  onClick={printShipmentLabels}
                >
                  <Printer size={19} />
                  Print labels ({shipmentBarcodes.length})
                </button>
              )}

              <button
                type="button"
                className="shipment-primary"
                disabled={!canSubmit}
                onClick={submitShipments}
              >
                {submitting ? (
                  <LoaderCircle
                    size={19}
                    className="shipment-spinner"
                  />
                ) : (
                  <Send size={19} />
                )}

                {submitting
                  ? "Submitting..."
                  : "Submit shipments"}
              </button>
            </footer>
          </>
        ) : (
          <>
            {/* Add shipment header */}

            <section className="shipment-add-header">
              <button
                type="button"
                className="shipment-back"
                aria-label="Return to shipment queue"
                onClick={returnToQueue}
              >
                <ArrowLeft size={23} />
              </button>

              <div>
                <h2>Add shipment</h2>
                <p>Configure an outgoing inventory entry.</p>
              </div>
            </section>

            {/* Company and product selection */}

            <div className="shipment-selection-grid">
              {/* Companies */}

              <section className="shipment-panel">
                <div className="shipment-panel-header">
                  <div className="shipment-panel-icon">
                    <Building2 size={21} />
                  </div>

                  <div>
                    <h3>Companies</h3>
                    <p>Select destination company</p>
                  </div>

                  <span className="shipment-count">
                    {companies.length}
                  </span>
                </div>

                <div className="shipment-list">
                  {loadingCompanies ? (
                    <div className="shipment-list-empty">
                      <LoaderCircle
                        size={24}
                        className="shipment-spinner"
                      />
                      Loading companies...
                    </div>
                  ) : companies.length === 0 ? (
                    <div className="shipment-list-empty">
                      No companies found.
                    </div>
                  ) : (
                    companies.map((company) => {
                      const selected =
                        company.COMPANY_ID === selectedCompanyId;

                      return (
                        <button
                          type="button"
                          key={company.COMPANY_ID}
                          className={`shipment-entry ${
                            selected ? "selected" : ""
                          }`}
                          aria-pressed={selected}
                          onClick={() =>
                            selectCompany(company.COMPANY_ID)
                          }
                        >
                          <div className="shipment-entry-icon">
                            <Building2 size={19} />
                          </div>

                          <span className="shipment-entry-name">
                            {company.NAME}
                          </span>

                          <div className="shipment-selection">
                            {selected && <Check size={15} />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Products */}

              <section className="shipment-panel">
                <div className="shipment-panel-header">
                  <div className="shipment-panel-icon">
                    <Package size={21} />
                  </div>

                  <div>
                    <h3>Products</h3>
                    <p>
                      {selectedCompany
                        ? selectedCompany.NAME
                        : "Select a company first"}
                    </p>
                  </div>

                  <span className="shipment-count">
                    {products.length}
                  </span>
                </div>

                <div className="shipment-list">
                  {!selectedCompanyId ? (
                    <div className="shipment-list-empty">
                      <PackageOpen size={30} />
                      Select a company to load products.
                    </div>
                  ) : loadingProducts ? (
                    <div className="shipment-list-empty">
                      <LoaderCircle
                        size={24}
                        className="shipment-spinner"
                      />
                      Loading products...
                    </div>
                  ) : products.length === 0 ? (
                    <div className="shipment-list-empty">
                      No eligible products found.
                    </div>
                  ) : (
                    products.map((product) => {
                      const selected =
                        product.PRODUCT_ID === selectedProductId;

                      return (
                        <button
                          type="button"
                          key={product.PRODUCT_ID}
                          className={`shipment-entry ${
                            selected ? "selected" : ""
                          }`}
                          aria-pressed={selected}
                          onClick={() =>
                            setSelectedProductId(
                              product.PRODUCT_ID
                            )
                          }
                        >
                          <div className="shipment-entry-icon">
                            <Package size={19} />
                          </div>

                          <div className="shipment-product-info">
                            <span className="shipment-entry-name">
                              {product.NAME}
                            </span>

                            <small>
                              ID: {product.PRODUCT_ID}
                            </small>
                          </div>

                          <div className="shipment-selection">
                            {selected && <Check size={15} />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>
            </div>

            {/* Employee and quantity */}

            <div className="shipment-selection-grid">
              <section className="shipment-panel">
                <div className="shipment-panel-header">
                  <div className="shipment-panel-icon">
                    <Users size={21} />
                  </div>

                  <div>
                    <h3>Employees</h3>
                    <p>Assign responsible employee</p>
                  </div>

                  <span className="shipment-count">
                    {employees.length}
                  </span>
                </div>

                <div className="shipment-list shipment-employee-list">
                  {loadingEmployees ? (
                    <div className="shipment-list-empty">
                      <LoaderCircle
                        size={24}
                        className="shipment-spinner"
                      />
                      Loading employees...
                    </div>
                  ) : employees.length === 0 ? (
                    <div className="shipment-list-empty">
                      No employees found.
                    </div>
                  ) : (
                    employees.map((employee) => {
                      const selected =
                        employee.EMPLOYEE_ID ===
                        selectedEmployeeId;

                      return (
                        <button
                          type="button"
                          key={employee.EMPLOYEE_ID}
                          className={`shipment-entry ${
                            selected ? "selected" : ""
                          }`}
                          aria-pressed={selected}
                          onClick={() =>
                            setSelectedEmployeeId(
                              employee.EMPLOYEE_ID
                            )
                          }
                        >
                          <div className="shipment-avatar">
                            {employee.NAME.charAt(0).toUpperCase()}
                          </div>

                          <span className="shipment-entry-name">
                            {employee.NAME}
                          </span>

                          <div className="shipment-selection">
                            {selected && <Check size={15} />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Shipment configuration */}

              <section className="shipment-panel">
                <div className="shipment-panel-header">
                  <div className="shipment-panel-icon">
                    <Package size={21} />
                  </div>

                  <div>
                    <h3>Shipment configuration</h3>
                    <p>Specify outgoing quantity</p>
                  </div>
                </div>

                <div className="shipment-configuration">
                  <label htmlFor="new-shipment-quantity">
                    Quantity
                  </label>

                  <input
                    id="new-shipment-quantity"
                    className="shipment-large-input"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    value={quantity}
                    onChange={(event) =>
                      setQuantity(event.target.value)
                    }
                  />

                  <div className="shipment-summary">
                    <h4>Shipment summary</h4>

                    <div className="shipment-summary-row">
                      <span>Company</span>
                      <strong>
                        {selectedCompany?.NAME || "Not selected"}
                      </strong>
                    </div>

                    <div className="shipment-summary-row">
                      <span>Product</span>
                      <strong>
                        {selectedProduct?.NAME || "Not selected"}
                      </strong>
                    </div>

                    <div className="shipment-summary-row">
                      <span>Employee</span>
                      <strong>
                        {selectedEmployee?.NAME || "Not selected"}
                      </strong>
                    </div>

                    <div className="shipment-summary-row">
                      <span>Quantity</span>
                      <strong>{quantity || "0"}</strong>
                    </div>
                  </div>
                </div>
              </section>
            </div>

            {/* Error feedback */}

            {error && (
              <div className="shipment-error" role="alert">
                <AlertCircle size={21} />
                <span>{error}</span>
              </div>
            )}

            {/* Add shipment footer */}

            <footer className="shipment-footer">
              <span className="shipment-footer-message">
                {canAddShipment
                  ? "Ready to add shipment"
                  : "Complete all required selections"}
              </span>

              <button
                type="button"
                className="shipment-secondary"
                onClick={returnToQueue}
              >
                Cancel
              </button>

              <button
                type="button"
                className="shipment-primary"
                disabled={!canAddShipment}
                onClick={addShipment}
              >
                <Plus size={19} />
                Add to shipment queue
              </button>
            </footer>
          </>
        )}
      </div>
    </MODAL_BASE>
  );
}