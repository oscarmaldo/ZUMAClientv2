import { useState } from "react";
import {
  Boxes,
  ArrowLeftRight,
  Barcode,
  Truck,
  Printer,
  History,
  RefreshCw,
  ArrowUpRight,
  ChevronRight,
} from "lucide-react";

import ACTIVATION_MODAL from "./Screens/activation.modal";
import Main_Shipment from "./Screens/shipment.modal";
import AMAZON_MODAL from "./Screens/amazon.print";
import BARCODE_MODAL from "./Screens/label_modal";
import HISTORY_MODAL from "./Screens/histroy_log_modal";

import "./App.css";

type ModalType =
  | "activation"
  | "amazon"
  | "shipment"
  | "label"
  | "history";

const operations = [
  {
    id: "activation",
    title: "Product Activation",
    description: "Activate products and assign inventory.",
    icon: ArrowLeftRight,
  },
  {
    id: "amazon",
    title: "Amazon Print",
    description: "Manage Amazon products and print UPC labels.",
    icon: Barcode,
  },
  {
    id: "shipment",
    title: "Shipment",
    description: "Prepare and manage product shipments.",
    icon: Truck,
  },
  {
    id: "label",
    title: "Generate Barcodes",
    description: "Generate and print product barcode labels.",
    icon: Printer,
  },
] as const;

function App() {
  const [activeModal, setActiveModal] =
    useState<ModalType | null>(null);

  const [refreshVersion, setRefreshVersion] = useState(0);

  const openModal = (modal: ModalType) => {
    setActiveModal(modal);
  };

  const closeModal = () => {
    setActiveModal(null);
  };

  const hardRefresh = () => {
    setRefreshVersion((previous) => previous + 1);
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <div className="brand-icon">
              <Boxes size={25} />
            </div>
            <div className="brand-text">
              <h1>ZUMA</h1>
              <span>Inventory Management</span>
            </div>
          </div>
          <div className="server-status">
            <span className="status-dot" />
            Not connected
          </div>
        </div>
      </header>

      <main className="dashboard">
        <section className="dashboard-intro">
          <span className="eyebrow">Workspace / Overview</span>
          <h2>Inventory operations</h2>
          <p>Manage products, shipments and label printing.</p>
        </section>

        <div className="section-header">
          <h3>Quick actions</h3>
          <button
            type="button"
            className="refresh-button"
            onClick={hardRefresh}
          >
            <RefreshCw size={17} />
            Refresh
          </button>
        </div>

        <section className="operations-grid">
          {operations.map((operation) => {
            const Icon = operation.icon;

            return (
              <button
                type="button"
                key={operation.id}
                className="operation-card"
                onClick={() => openModal(operation.id)}
              >
                <div className="operation-card-top">
                  <div className="operation-icon">
                    <Icon size={27} strokeWidth={1.8} />
                  </div>
                  <ArrowUpRight size={20} className="operation-arrow" />
                </div>
                <div className="operation-card-content">
                  <h3>{operation.title}</h3>
                  <p>{operation.description}</p>
                </div>
              </button>
            );
          })}
        </section>

        <button
          type="button"
          className="history-card"
          onClick={() => openModal("history")}
        >
          <div className="history-icon">
            <History size={23} />
          </div>
          <div className="history-content">
            <h3>Recent activity</h3>
            <p>View inventory transaction history</p>
          </div>
          <ChevronRight size={22} className="history-arrow" />
        </button>

        <footer className="dashboard-footer">
          <span>ZUMA Inventory System</span>
          <span>Operations workspace</span>
        </footer>
      </main>

      {/* Product Activation */}
      {activeModal === "activation" && (
        <ACTIVATION_MODAL
          visible={true}
          set_visible={(visible) => {
            if (!visible) closeModal();
          }}
          title="Product Activation"
          refresh={refreshVersion}
          modal_completion={closeModal}
        />
      )}

      {/* Shipment */}
      {activeModal === "shipment" && (
        <Main_Shipment
          visible={true}
          set_visible={(visible) => {
            if (!visible) closeModal();
          }}
          title="Product Shipment"
          refresh={refreshVersion}
          modal_completion={closeModal}
        />
      )}

      {/* Amazon Print */}
      {activeModal === "amazon" && (
        <AMAZON_MODAL
          visible={true}
          set_visible={(visible) => {
            if (!visible) closeModal();
          }}
          title="Amazon Print"
          refresh={refreshVersion}
          modal_completion={closeModal}
        />
      )}

      {/* Barcode Generation */}
      {activeModal === "label" && (
        <BARCODE_MODAL
          visible={true}
          set_visible={(visible) => {
            if (!visible) closeModal();
          }}
          title="Barcode Generation"
          refresh={refreshVersion}
          modal_completion={closeModal}
        />
      )}

      {/* History Log */}
      {activeModal === "history" && (
        <HISTORY_MODAL
          visible={true}
          set_visible={(visible) => {
            if (!visible) closeModal();
          }}
          title="Transaction History"
          refresh={refreshVersion}
          modal_completion={closeModal}
        />
      )}
    </div>
  );
}

export default App;
