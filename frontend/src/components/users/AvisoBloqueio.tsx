import { Lock } from "lucide-react";
import { useState } from "react";

export function isLocked(user: { lockedUntil?: string | null }) {
  return Boolean(user.lockedUntil) && new Date(user.lockedUntil as string).getTime() > Date.now();
}

export function AvisoBloqueio({ lockedUntil, canUnlock, onUnlock }: {
  lockedUntil: string;
  canUnlock: boolean;
  onUnlock: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const horario = new Date(lockedUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  async function unlock() {
    setBusy(true);
    try {
      await onUnlock();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="alert warning users-lock-alert" role="status">
      <Lock size={16} aria-hidden="true" />
      <div className="users-lock-text">
        <strong>Bloqueado até {horario}</strong>
        <small>Muitas senhas erradas. Desbloquear mantém a senha atual.</small>
      </div>
      {canUnlock && (
        <button type="button" className="primary-button" disabled={busy} onClick={unlock}>
          {busy ? "Aguarde…" : "Desbloquear"}
        </button>
      )}
    </div>
  );
}
