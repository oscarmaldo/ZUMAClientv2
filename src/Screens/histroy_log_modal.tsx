import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, ArrowLeftRight, Clock3, History, LoaderCircle,
  PackageMinus, RefreshCw, RotateCcw, Search, Truck, X,
} from "lucide-react";
import MODAL_BASE from "../Components/modal.base";
import { http_req } from "../http/req";
import "./history.modal.css";

const http = http_req();
const POLL_INTERVAL = 5_000;
const REQUEST_TIMEOUT = 8_000;

type Feed = "shipment" | "activation" | "reduction" | "other";
type Filter = "all" | Feed;
type RevertState = "sending" | "submitted" | "unconfirmed";

interface HistoryRow {
  transactionID: string;
  kind: Feed;
  action: string;
  productID: string;
  productName: string;
  employeeID: string;
  employeeName: string;
  quantity: number;
  timestamp: number;
  index: number;
  reversed: boolean;
}

interface HistoryModalProps {
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  refresh: number;
  modal_completion: (visible: boolean) => void;
}

interface RevertResponse {
  error: boolean;
  process_des?: string;
}

const FEED_LABELS: Record<Feed, string> = {
  shipment: "Shipment",
  activation: "Activation",
  reduction: "Reduction",
  other: "Other",
};
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "activation", label: "Activations" },
  { id: "reduction", label: "Reductions" },
  { id: "shipment", label: "Shipments" },
];

const reversalRequests = new Map<string, RevertState>();
const statusLabel: Record<RevertState, string> = {
  sending: "Sending reversal…",
  submitted: "Reversal sent",
  unconfirmed: "Outcome unconfirmed",
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;

const parseHistory = (response: unknown): HistoryRow[] => {
  const packet = asRecord(response);
  if (packet?.error !== false || !Array.isArray(packet.data)) {
    throw new Error(typeof packet?.process_des === "string"
      ? packet.process_des : "Invalid transaction history response.");
  }
  const seen = new Set<string>();
  const rows = packet.data.map((entry: unknown): HistoryRow => {
    const item = asRecord(entry);
    const id = item?.TRANSACTIONID;
    if (!item || typeof id !== "string" || !id.trim() || seen.has(id)) {
      throw new Error("Invalid or duplicate transaction ID in history.");
    }
    seen.add(id);
    const action = String(item.ACTION ?? "").toLowerCase().trim();
    const kind: Feed = action === "consumption" || action === "reduction" || action === "release"
      ? "reduction" : action === "activation" || action === "shipment" ? action : "other";
    const reversed = item.REVERSED;
    if (reversed !== 0 && reversed !== 1 && reversed !== "0" && reversed !== "1" && reversed !== true && reversed !== false) {
      throw new Error("Missing or invalid REVERSED flag for " + id);
    }
    const quantity = Number(item.QUANTITY);
    if (item.QUANTITY == null || !Number.isFinite(quantity)) {
      throw new Error("Invalid quantity for " + id);
    }
    return {
      transactionID: id,
      kind,
      action,
      productID: String(item.PRODUCT_ID ?? ""),
      productName: String(item.PRODUCT_NAME ?? item.PRODUCT_ID ?? "Unknown product"),
      employeeID: String(item.EMPLOYEE_ID ?? ""),
      employeeName: String(item.EMPLOYEE_NAME ?? item.EMPLOYEE_ID ?? "Unknown employee"),
      quantity,
      timestamp: Date.parse(String(item.DATE ?? "")),
      index: Number(item.index) || 0,
      reversed: reversed === 1 || reversed === "1" || reversed === true,
    };
  });
  return rows.sort((a, b) =>
    (Number.isFinite(b.timestamp) ? b.timestamp : 0) -
    (Number.isFinite(a.timestamp) ? a.timestamp : 0) || b.index - a.index);
};

// Timeout also protects against an HTTP wrapper that never invokes either callback.
const readHistory = (): Promise<HistoryRow[]> =>
  new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("Transaction history timed out.")), REQUEST_TIMEOUT);
    const fail = (error: unknown) => {
      window.clearTimeout(timer);
      reject(error);
    };
    try {
      void http.getTransactionLog<unknown>((result) => {
        try {
          const rows = parseHistory(result);
          window.clearTimeout(timer);
          resolve(rows);
        } catch (error) {
          fail(error);
        }
      }, fail).catch(fail);
    } catch (error) {
      fail(error);
    }
  });

const dateLabel = (value: number) => Number.isFinite(value)
  ? new Date(value).toLocaleString(undefined, {
      month: "short", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit", second: "2-digit",
    })
  : "Unknown time";

export default function HISTORY_MODAL({
  visible, set_visible, title, refresh, modal_completion,
}: HistoryModalProps) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [selectedID, setSelectedID] = useState<string | null>(null);
  const [requests, setRequests] = useState(() => new Map(reversalRequests));
  const [notice, setNotice] = useState("");
  const pollRef = useRef<(() => void) | null>(null);
  const activeRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let inFlight = false;
    let queued = false;
    activeRef.current = true;
    setLoading(true);
    setLoadError("");
    setRequests(new Map(reversalRequests));

    const poll = async () => {
      if (cancelled) return;
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      setPolling(true);
      try {
        const data = await readHistory();
        if (cancelled) return;
        // Only the server's REVERSED flag confirms the reversal.
        for (const row of data) {
          if (row.reversed) reversalRequests.delete(row.transactionID);
        }
        setRows(data);
        setSelectedID(previous => previous && data.some(row => row.transactionID === previous && !row.reversed) ? previous : null);
        setLoadError("");
        setLastUpdated(Date.now());
        setRequests(new Map(reversalRequests));
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Unable to load history.");
      } finally {
        inFlight = false;
        if (!cancelled) {
          setLoading(false);
          setPolling(false);
          if (queued) {
            queued = false;
            void poll();
          }
        }
      }
    };

    pollRef.current = () => { void poll(); };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, POLL_INTERVAL);
    return () => {
      cancelled = true;
      activeRef.current = false;
      pollRef.current = null;
      window.clearInterval(timer);
    };
  }, [visible, refresh]);

  const query = search.trim().toLowerCase();
  const activeRows = useMemo(() => rows.filter(row => !row.reversed), [rows]);
  const filteredRows = useMemo(() => activeRows.filter(row => {
    if (filter !== "all" && row.kind !== filter) return false;
    return !query || [
      row.transactionID, row.productID, row.productName,
      row.employeeID, row.employeeName, row.action,
    ].some(value => value.toLowerCase().includes(query));
  }), [activeRows, filter, query]);
  const selected = activeRows.find(row => row.transactionID === selectedID);
  const stale = Boolean(loadError);
  const syncRequests = () => {
    if (activeRef.current) setRequests(new Map(reversalRequests));
  };

  const requestReversal = () => {
    if (!selected || selected.reversed || selected.kind === "other" ||
        stale || loading || reversalRequests.has(selected.transactionID)) return;
    const id = selected.transactionID;
    reversalRequests.set(id, "sending");
    syncRequests();
    setSelectedID(null);
    setNotice("");

    const finish = (state: RevertState, message: string) => {
      reversalRequests.set(id, state);
      if (activeRef.current) {
        syncRequests();
        setNotice(message);
        pollRef.current?.();
      }
    };

    const timer = window.setTimeout(() => {
      if (reversalRequests.get(id) === "sending") {
        finish("unconfirmed", `No confirmed response for ${id}.`);
      }
    }, REQUEST_TIMEOUT);
    const fail = () => {
      window.clearTimeout(timer);
      if (reversalRequests.get(id) === "sending") {
        finish("unconfirmed", `No confirmed response for ${id}. Check history before retrying.`);
      }
    };
    try {
      void http.revertTransaction<RevertResponse>(
        { transactionID: id },
        (result) => {
          window.clearTimeout(timer);
          // Ignore a late response after the server has confirmed reversal or
          // the request has already been marked unconfirmed.
          if (reversalRequests.get(id) !== "sending") return;
          if (result?.error === false) {
            finish("submitted", `Reversal sent for ${id}. Refreshing history.`);
          } else {
            finish("unconfirmed", result?.process_des || `Reversal of ${id} is unconfirmed.`);
          }
        },
        fail,
      ).catch(fail);
    } catch {
      fail();
    }
  };

  const reset = () => {
    setFilter("all");
    setSearch("");
    setSelectedID(null);
    setNotice("");
  };

  const close = () => {
    reset();
    modal_completion(false);
  };

  return (
    <MODAL_BASE
      visible={visible}
      title={title}
      set_visible={(value) => { if (value) set_visible(true); else close(); }}
      reset={reset}
    >
      <div className="history-modal">
        <header className="hm-header">
          <div>
            <h2><History size={22} /> Transaction history</h2>
            <div className="hm-live">
              <span className={`hm-dot ${stale ? "stale" : ""}`} />
              {loading ? "Loading history…" : stale ? "Connection interrupted" : "Live · every 5 seconds"}
              {lastUpdated !== null && <span>· Last sync {new Date(lastUpdated).toLocaleTimeString()}</span>}
            </div>
          </div>
          <button type="button" className="hm-button" onClick={() => pollRef.current?.()} disabled={polling}>
            <RefreshCw size={17} className={polling ? "hm-spin" : ""} /> Refresh
          </button>
        </header>

        <div className="hm-toolbar">
          <div className="hm-tabs" role="group" aria-label="Transaction action">
            {FILTERS.map(item => (
              <button key={item.id} type="button" aria-pressed={filter === item.id}
                className={filter === item.id ? "selected" : ""}
                onClick={() => setFilter(item.id)}>
                {item.id === "all" ? <History size={17} /> : item.id === "activation" ? <ArrowLeftRight size={17} /> : item.id === "reduction" ? <PackageMinus size={17} /> : <Truck size={17} />}
                {item.label}
                <span>{item.id === "all" ? activeRows.length : activeRows.filter(row => row.kind === item.id).length}</span>
              </button>
            ))}
          </div>
          <div className="hm-search">
            <Search size={18} />
            <input value={search} onChange={event => setSearch(event.target.value)}
              placeholder="Search product, employee or transaction ID" aria-label="Search history" />
            {search && <button type="button" className="hm-icon-button" aria-label="Clear search" onClick={() => setSearch("")}><X size={16} /></button>}
          </div>
        </div>

        {stale && (
          <div className="hm-alert" role="alert">
            <AlertCircle size={18} />
            <div>History is out of date. Reversal is disabled until history refreshes.
              <p>{loadError}</p>
            </div>
          </div>
        )}
        {notice && (
          <div className="hm-notice" role="status">
            <AlertCircle size={18} /><span>{notice}</span>
            <button type="button" className="hm-icon-button" aria-label="Dismiss message" onClick={() => setNotice("")}><X size={16} /></button>
          </div>
        )}

        {selectedID && (
          <section className="hm-confirm" role="region" aria-label="Confirm transaction reversal">
            <div className="hm-confirm-title"><RotateCcw size={20} /><h3>Revert transaction {selectedID}?</h3></div>
            <p>This requests reversal of the entire transaction stack.</p>
            {selected ? (
              <p>{FEED_LABELS[selected.kind]} · {selected.productName} · Quantity {selected.quantity}</p>
            ) : <p>This transaction is no longer in the current history.</p>}
            <div className="hm-confirm-actions">
              <button type="button" className="hm-button" onClick={() => setSelectedID(null)}>Cancel</button>
              <button type="button" className="hm-danger" disabled={!selected || selected.reversed || selected.kind === "other" || stale || loading || requests.has(selectedID)} onClick={requestReversal}>
                <RotateCcw size={17} /> Confirm reversal
              </button>
            </div>
          </section>
        )}

        <div className="hm-list" aria-busy={loading}>
          {loading && !activeRows.length ? (
            <div className="hm-empty"><LoaderCircle className="hm-spin" size={26} />Loading transactions…</div>
          ) : filteredRows.length === 0 ? (
            <div className="hm-empty"><History size={29} />{stale ? "History unavailable." : "No matching transactions."}</div>
          ) : filteredRows.map(row => {
            const state = requests.get(row.transactionID);
            const Icon = row.kind === "shipment" ? Truck : row.kind === "activation" ? ArrowLeftRight : row.kind === "reduction" ? PackageMinus : History;
            return (
              <article className="hm-transaction" key={row.transactionID}>
                <div className="hm-transaction-head">
                  <div className="hm-transaction-meta">
                    <strong className="hm-id">{row.transactionID}</strong>
                    <span><Clock3 size={14} /> {dateLabel(row.timestamp)}</span>
                  </div>
                  {state
                      ? <span className="hm-request-status">{state === "sending" && <LoaderCircle size={15} className="hm-spin" />}{statusLabel[state]}</span>
                      : <button type="button" className="hm-revert" disabled={loading || stale || selectedID !== null || row.kind === "other"}
                          onClick={() => setSelectedID(row.transactionID)}>
                          <RotateCcw size={16} /> Revert
                        </button>}
                </div>
                <div className="hm-rows">
                  <div className="hm-row">
                    <div className={`hm-type-icon ${row.kind}`}><Icon size={20} /></div>
                    <div className="hm-product">
                      <strong>{row.productName}</strong>
                      <span>{row.productID}</span>
                    </div>
                    <div className="hm-row-details">
                      <span className={`hm-kind ${row.kind}`}>{row.kind === "other" ? row.action || "Other" : FEED_LABELS[row.kind]}</span>
                    </div>
                    <div className="hm-employee"><strong>{row.employeeName}</strong><span>{row.employeeID}</span></div>
                    <div className="hm-quantity"><strong>{row.quantity}</strong><span>Qty</span></div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <footer className="hm-footer">
          <span>{filteredRows.length} of {activeRows.length} transactions</span>
          <button type="button" className="hm-button hm-done" onClick={close}>Done</button>
        </footer>
      </div>
    </MODAL_BASE>
  );
}
