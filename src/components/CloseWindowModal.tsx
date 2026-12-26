import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { LogOut, Minimize2, X } from "lucide-react";

type CloseWindowModalProps = {
  open: boolean;
  accentColor?: string;
  onClose: () => void;
  onSelect: (action: "tray" | "exit", remember: boolean) => void | Promise<void>;
};

export function CloseWindowModal({ open, accentColor, onClose, onSelect }: CloseWindowModalProps) {
  const [remember, setRemember] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const submittingRef = useRef(false);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setRemember(false);
    submittingRef.current = false;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      cardRef.current?.querySelector<HTMLButtonElement>(".close-option-card.is-tray")?.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !cardRef.current) return;
      const focusables = Array.from(
        cardRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      prevFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const handleSelect = (action: "tray" | "exit") => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    void onSelect(action, remember);
  };

  const modal = (
    <div
      className="close-modal-backdrop"
      role="presentation"
      style={accentColor ? ({ "--accent": accentColor } as CSSProperties) : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={cardRef}
        className="close-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="close-modal-head">
          <div>
            <h2 id="close-modal-title">Đóng cửa sổ</h2>
            <p>Chọn hành động khi đóng cửa sổ</p>
          </div>
          <button
            type="button"
            className="close-modal-close"
            aria-label="Hủy"
            onClick={() => onCloseRef.current()}
          >
            <X size={16} />
          </button>
        </div>

        <div className="close-modal-options">
          <button
            type="button"
            className="close-option-card is-tray"
            onClick={() => handleSelect("tray")}
          >
            <span className="close-option-icon" aria-hidden="true">
              <Minimize2 size={20} strokeWidth={2.2} />
            </span>
            <span className="close-option-copy">
              <strong>Thu nhỏ vào khay</strong>
              <small>Ứng dụng sẽ tiếp tục chạy nền</small>
            </span>
          </button>

          <button
            type="button"
            className="close-option-card is-exit"
            onClick={() => handleSelect("exit")}
          >
            <span className="close-option-icon" aria-hidden="true">
              <LogOut size={20} strokeWidth={2.2} />
            </span>
            <span className="close-option-copy">
              <strong>Thoát ứng dụng</strong>
              <small>Đóng hoàn toàn ứng dụng</small>
            </span>
          </button>
        </div>

        <label className="close-modal-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          <span className="close-modal-check" aria-hidden="true" />
          <span>Ghi nhớ lựa chọn của tôi và không hỏi lại</span>
        </label>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}
