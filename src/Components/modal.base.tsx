import { useEffect, useRef } from "react";
import type { PropsWithChildren } from "react";
import "./modal.base.css";

type ModalBaseProps = PropsWithChildren<{
  visible: boolean;
  set_visible: (visible: boolean) => void;
  title: string;
  reset?: () => void;
}>;

export default function MODAL_BASE({
  visible,
  set_visible,
  title,
  reset,
  children,
}: ModalBaseProps) {
  const modalRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const modal = modalRef.current;

    if (!modal) return;

    if (visible && !modal.open) {
      modal.showModal();
    } else if (!visible && modal.open) {
      modal.close();
    }
  }, [visible]);

  const closeModal = () => {
    set_visible(false);
    reset?.();
  };

  return (
    <dialog
      ref={modalRef}
      className="modal-base"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        closeModal();
      }}
    >
      <div className="modal-container">
        <div className="modal-header">
          <span>Utility</span>

          <span>{title}</span>

          <button
            type="button"
            className="modal-close"
            onClick={closeModal}
            aria-label="Close modal"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M6 6L18 18M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="modal-divider" />

        <div className="modal-content">
          {children}
        </div>
      </div>
    </dialog>
  );
}