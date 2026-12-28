import {
  Truck,
  ArrowLeftRight,
  PackageMinus,
  History,
} from "lucide-react";

import MODAL_BASE from "../Components/modal.base";

import ShipmentLog from "../Components/Log/shipmentLogMain";
import ActivationDisplay from "../Components/Log/activationLogMain";
import ReductionDisplay from "../Components/Log/reductionLogMain";

import "./history.modal.css";

interface HistoryModalProps {
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  refresh: number;
  modal_completion?: (visible: boolean) => void;
}

export default function Log({
  visible,
  set_visible,
  title,
  refresh,
}: HistoryModalProps) {
  return (
    <MODAL_BASE

      visible={visible}
      set_visible={set_visible}
      title={title}
    >
      <div className="history-modal">
        {/* Introduction */}

        <section className="history-modal-intro">
          <div className="history-modal-intro-icon">
            <History size={26} />
          </div>

          <div>
            <h2>Inventory history</h2>
            <p>
              Review shipments, product activations and
              inventory reductions.
            </p>
          </div>
        </section>

        {/* Shipment History */}

        <section className="history-modal-panel">
          <div className="history-modal-panel-header">
            <div className="history-modal-panel-icon">
              <Truck size={22} />
            </div>

            <div>
              <h3>Shipment History</h3>
              <p>Outgoing inventory and company shipments</p>
            </div>
          </div>

          <div className="history-modal-panel-content">
            <ShipmentLog refresh={refresh} />
          </div>
        </section>

        {/* Activation History */}

        <section className="history-modal-panel">
          <div className="history-modal-panel-header">
            <div className="history-modal-panel-icon">
              <ArrowLeftRight size={22} />
            </div>

            <div>
              <h3>Product Activation History</h3>
              <p>Previously activated inventory</p>
            </div>
          </div>

          <div className="history-modal-panel-content">
            <ActivationDisplay refresh={refresh} />
          </div>
        </section>

        {/* Reduction History */}

        <section className="history-modal-panel">
          <div className="history-modal-panel-header">
            <div className="history-modal-panel-icon">
              <PackageMinus size={22} />
            </div>

            <div>
              <h3>Product Reduction History</h3>
              <p>Inventory releases and reductions</p>
            </div>
          </div>

          <div className="history-modal-panel-content">
            <ReductionDisplay refresh={refresh} />
          </div>
        </section>

        <footer className="history-modal-footer">
          <span>ZUMA Inventory System</span>

          <button
            type="button"
            className="history-modal-close-button"
            onClick={() => set_visible(false)}
          >
            Close history
          </button>
        </footer>
      </div>
    </MODAL_BASE>
  );
}