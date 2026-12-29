const BASE_URL = "http://192.168.1.248:3001";
const TEMP_URL = "http://76.82.54.89:3001";

const AMAZON_BASE_URL = "http://192.168.1.248:3006";
const AMAZON_TEMP_URL = "http://76.82.54.89:3006";

// 0 = Localhost; 1 = Remote server
const USE_TEMP_URL: 0 | 1 = 0;

const base_url = USE_TEMP_URL ? TEMP_URL : BASE_URL;
const amazon_url = USE_TEMP_URL ? AMAZON_TEMP_URL : AMAZON_BASE_URL;

// Confirm these paths against the Express router running on port 3006.
const AMAZON_ROUTES = {
  getProducts: "/getProducts",
  addProduct: "/addProduct",
  editProduct: "/editProduct",
  removeProduct: "/removeProduct",
  generateLabels: "/printJob",
} as const;

type Callback<T = any> = (result: T) => void;
type HttpMethod = "GET" | "POST";
type ID = string | number;

interface CompanyArgs {
  COMPANY_ID: ID;
}

export interface BarcodeData {
  PRODUCT_ID: ID;
  QUANTITY: number;
  NAME?: string;
  PRODUCT_NAME: string;
  MULTIPLIER: number;
  EMPLOYEE_ID: ID;
}

export interface AmazonUPCData {
  name: string;
  upc: string;
}
export interface AmazonProduct extends AmazonUPCData {
  id: string;
}
export interface AmazonEditData extends AmazonUPCData {
  id: string;
}
export interface AmazonMutationResponse {
  valid: boolean;
  message: string;
}

export interface AmazonPrintOptions {
  labelW_in?: number;
  labelH_in?: number;
  heightAdjust_in?: number;
  paddingPt?: number;
  borderPt?: number;
  rounded?: boolean;
  nameFontPt?: number;
  indexFontPt?: number;
  topBandPt?: number;
  indexStart?: number;
}

export interface AmazonPrintData {
  product: AmazonUPCData;
  quantity: number;
  opts?: AmazonPrintOptions;
}

export type AmazonPrintResponse =
  | string
  | ArrayBuffer
  | Record<string, unknown>
  | unknown[];

// Inventory history response types.
export interface HistoryResponse<T> {
  error: boolean;
  data: T[];
  process_des: string;
  status: number;
}

interface BaseHistoryEntry {
  PRODUCT_ID: string;
  PRODUCT_NAME: string;
  EMPLOYEE_ID: string;
  EMPLOYEE_NAME: string;
  QUANTITY: number;
  TRANSACTIONID: string;
}

export interface ShipmentLogEntry extends BaseHistoryEntry {
  SHIPMENT_ID: string;
  SHIPMENT_DATE: string;
  COMPANY_ID: string;
  TYPE: string;
}

export interface ActivationLogEntry extends BaseHistoryEntry {
  INDEX: number;
  ACTIVATION_ID: string;
  DATE: string;
}

export interface ReductionLogEntry extends BaseHistoryEntry {
  entry_num: number;
  CONSUMP_ID: string;
  DATETIME: string;
  ORIGIN: string;
}

export interface TransactionLogEntry extends BaseHistoryEntry {
  index: number;
  ACTIVATION_STACK: string;
  RELEASE_STACK: string;
  SHIPMENT_STACK: string;
  BARCODE_STACK: string;
  REVERSED: 0 | 1;
  ACTION: string;
  DATE: string;
  before_stock: string | null;
  after_stock: string | null;
}

export interface RevertTransactionData {
  transactionID: string;
}

// This response acknowledges the request; the current backend does not
// wait for completion of the reversal engine.
export interface RevertTransactionResponse {
  error: boolean;
  data?: RevertTransactionData;
  process_des?: string;
  status?: number;
}

interface ApiStatusResponse {
  status: boolean;
}

const request = async <T>(
  endpoint: string,
  method: HttpMethod,
  data?: object,
  timeout?: number,
  serverUrl: string = base_url,
  allowPdf = false,
): Promise<T> => {
  const controller = new AbortController();
  const timer = timeout
    ? setTimeout(() => controller.abort(), timeout)
    : undefined;
  const requestOptions: RequestInit = {
    method,
    ...(method === "GET" && endpoint === "/getTransactionLog" && { cache: "no-store" as const }),
    headers: { "Content-Type": "application/json" },
    redirect: "follow",
    signal: controller.signal,
    ...(data !== undefined && { body: JSON.stringify(data) }),
  };

  try {
    const response = await fetch(`${serverUrl}${endpoint}`, requestOptions);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    if (allowPdf) {
      const contentType =
        response.headers.get("Content-Type")?.toLowerCase() ?? "";
      if (
        contentType.includes("application/pdf") ||
        contentType.includes("application/octet-stream")
      ) {
        return (await response.arrayBuffer()) as unknown as T;
      }
      const body = await response.text();
      try {
        return JSON.parse(body) as T;
      } catch {
        return body as unknown as T;
      }
    }
    return (await response.json()) as T;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

const execute = async <T>(
  endpoint: string,
  method: HttpMethod,
  callback: Callback<T>,
  data?: object,
  onError?: (error: unknown) => void,
  serverUrl: string = base_url,
  allowPdf = false,
  timeout?: number,
): Promise<void> => {
  try {
    const result = await request<T>(
      endpoint,
      method,
      data,
      timeout,
      serverUrl,
      allowPdf,
    );
    callback(result);
  } catch (error) {
    console.error(`[API ERROR] ${serverUrl}${endpoint}`, error);
    onError?.(error);
  }
};

class http_request {
  // History reads use a bounded timeout so polling can recover.
  getShipmentLog = <T = HistoryResponse<ShipmentLogEntry>>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      "/getShipmentLog",
      "POST",
      callback,
      { TYPE: "122" },
      onError,
      base_url,
      false,
      8000,
    );

  getActivationLog = <T = HistoryResponse<ActivationLogEntry>>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      "/getActivationLog",
      "POST",
      callback,
      { TYPE: "122" },
      onError,
      base_url,
      false,
      8000,
    );

  getReductionLog = <T = HistoryResponse<ReductionLogEntry>>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      "/getReductionLog",
      "GET",
      callback,
      { TYPE: "122" },
      onError,
      base_url,
      false,
      8000,
    );

  getTransactionLog = <T = HistoryResponse<TransactionLogEntry>>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      "/getTransactionLog",
      "POST",
      callback,
      undefined,
      onError,
      base_url,
      false,
      8000,
    );

  // RevertTransactionSchema reads transactionID (case-sensitive).
  // Do not automatically retry a mutation after a network error.
  revertTransaction = <T = RevertTransactionResponse>(
    data: RevertTransactionData,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      "/revertTransaction",
      "POST",
      callback,
      {
        transactionID: data.transactionID,
      },
      onError,
    );

  getEmployees = <T = any>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) => execute("/get_employee_info", "GET", callback, undefined, onError);

  getProduct = <T = any>(
    type: boolean | number | string,
    callback: Callback<T>,
  ) =>
    execute("/get_activation_product_type", "POST", callback, {
      TYPE: type ? "122" : "44",
    });

  getProducts = <T = any>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) => execute("/get_products", "GET", callback, undefined, onError);

  getProductsByCompany = <T = any>(args: CompanyArgs, callback: Callback<T>) =>
    execute("/get_products_by_company", "POST", callback, {
      COMPANY_ID: args.COMPANY_ID,
    });

  getCompanyInfo = <T = any>(callback: Callback<T>) =>
    execute("/company_info", "GET", callback);

  sendActivation = <T = any>(
    data: object,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) => execute("/activate_product", "POST", callback, data, onError);

  sendActivationAndRelease = <T = any>(
    data: object,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) => execute("/act-red-product", "POST", callback, data, onError);

  genBarcode = <T = any>(
    data: BarcodeData,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      "/gen_barcode",
      "POST",
      callback,
      {
        PRODUCT_ID: data.PRODUCT_ID,
        QUANTITY: data.QUANTITY,
        NAME: data.NAME ?? "",
        PRODUCT_NAME: data.PRODUCT_NAME,
        MULTIPLIER: data.MULTIPLIER,
        EMPLOYEE_ID: data.EMPLOYEE_ID,
      },
      onError,
    );

  submit_shipment = <T = any>(data: object, callback: Callback<T>) =>
    execute("/shipment_insert", "POST", callback, data);

  productRelease = <T = any>(data: object, callback: Callback<T>) =>
    execute("/product_reduction", "POST", callback, data);

  // Amazon service — port 3006
  getAmazonProducts = <T = AmazonProduct[]>(
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      AMAZON_ROUTES.getProducts,
      "GET",
      callback,
      undefined,
      onError,
      amazon_url,
    );

  addUPC = <T = AmazonMutationResponse>(
    data: AmazonUPCData,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      AMAZON_ROUTES.addProduct,
      "POST",
      callback,
      data,
      onError,
      amazon_url,
    );

  editUPC = <T = AmazonMutationResponse>(
    data: AmazonEditData,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      AMAZON_ROUTES.editProduct,
      "POST",
      callback,
      data,
      onError,
      amazon_url,
    );

  deleteUPC = <T = AmazonMutationResponse>(
    data: { id: string },
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      AMAZON_ROUTES.removeProduct,
      "POST",
      callback,
      data,
      onError,
      amazon_url,
    );

  printAmazonLabel = <T = AmazonPrintResponse>(
    data: AmazonPrintData,
    callback: Callback<T>,
    onError?: (error: unknown) => void,
  ) =>
    execute(
      AMAZON_ROUTES.generateLabels,
      "POST",
      callback,
      data,
      onError,
      amazon_url,
      true,
    );

  get_api_status = async (callback: Callback<boolean>): Promise<void> => {
    let status = false;
    try {
      const result = await request<ApiStatusResponse>(
        "/api_status",
        "POST",
        undefined,
        1000,
      );
      status = Boolean(result?.status);
    } catch (error) {
      console.error("[API STATUS]", error);
    }
    callback(status);
  };
}

export const http_req = (): http_request => new http_request();
