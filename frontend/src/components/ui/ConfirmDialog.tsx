import { AlertTriangle } from "lucide-react";
import { ReactNode, useEffect } from "react";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "warning";
  onConfirm: () => void;
  onCancel: () => void;
  /** Quando o botão de cancelar também grava alguma coisa, o Esc precisa só desistir. */
  onEsc?: () => void;
};

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "warning",
  onConfirm,
  onCancel,
  onEsc = onCancel
}: ConfirmDialogProps) {
  // Esc cancela (antes não fazia nada: o diálogo ficava aberto por cima da janela, que ignora Esc enquanto ele existe).
  useEffect(() => {
    if (!open) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onEsc();
    };
    document.addEventListener("keydown", tecla, true);
    return () => document.removeEventListener("keydown", tecla, true);
  }, [open, onEsc]);

  if (!open) return null;

  return (
    <div className="modal-backdrop confirm-dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
      <section className={`panel confirm-dialog tone-${tone}`}>
        <div className="confirm-dialog-icon">
          <AlertTriangle size={22} />
        </div>
        <div className="confirm-dialog-content">
          <h2 id="confirm-dialog-title">{title}</h2>
          <div className="confirm-dialog-description">{description}</div>
          <div className="form-actions">
            <button className="secondary-button" type="button" onClick={onCancel}>
              {cancelLabel}
            </button>
            <button className={tone === "danger" ? "danger-button" : "primary-button"} type="button" onClick={onConfirm}>
              {confirmLabel}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
