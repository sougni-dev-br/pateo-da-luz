import { CircleCheck, Copy, Lock, Monitor, ShieldAlert, UserX } from "lucide-react";
import { useState } from "react";
import type { AppUser } from "../../api/client";
import { situacaoDeAcesso, VALIDADE_DA_SENHA_TEMPORARIA, type SituacaoKind } from "./situacao";

const ICONES: Record<SituacaoKind, typeof Lock> = {
  liberado: CircleCheck,
  conectado: Monitor,
  bloqueado: Lock,
  "nao-entrou": ShieldAlert,
  inativo: UserX,
};

export function QuadroAcesso({ user, senhaGerada, senhaIncerta = false, onUnlock, onDisconnect, onTemporaryPassword, onReactivate }: {
  user: AppUser;
  senhaGerada: string | null;
  // O pedido falhou sem resposta clara: o servidor pode ou não ter trocado a senha.
  senhaIncerta?: boolean;
  // Ação ausente = quem está vendo não pode executá-la neste usuário.
  onUnlock?: () => Promise<void>;
  onDisconnect?: () => void;
  onTemporaryPassword?: () => void;
  onReactivate?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // Guarda qual senha foi copiada: uma nova não pode aparecer como já copiada.
  const [copia, setCopia] = useState<{ senha: string; ok: boolean } | null>(null);
  const situacao = situacaoDeAcesso(user);
  const Icone = ICONES[situacao.kind];

  async function unlock() {
    setBusy(true);
    try {
      await onUnlock?.();
    } finally {
      setBusy(false);
    }
  }

  async function copiar() {
    const senha = senhaGerada ?? "";
    try {
      await navigator.clipboard.writeText(senha);
      setCopia({ senha, ok: true });
    } catch {
      setCopia({ senha, ok: false });
    }
  }

  return (
    <section className={`panel access-card is-${situacao.kind}`} aria-label="Situação de acesso">
      <div className="access-card-state">
        <Icone size={20} aria-hidden="true" />
        <div className="access-card-text">
          <strong>{situacao.rotulo}</strong>
          <small>{situacao.frase}</small>
          {situacao.alerta && <small className="access-card-alert">{situacao.alerta}</small>}
        </div>
      </div>

      <div className="access-card-actions">
        {situacao.kind === "bloqueado" && onUnlock && (
          <button type="button" className="primary-button" disabled={busy} onClick={unlock}>
            {busy ? "Aguarde…" : "Desbloquear"}
          </button>
        )}
        {situacao.kind === "conectado" && onDisconnect && (
          <button type="button" className="primary-button" onClick={onDisconnect}>Desconectar</button>
        )}
        {situacao.kind === "inativo" && onReactivate && (
          <button type="button" className="primary-button" onClick={onReactivate}>Reativar</button>
        )}
        {situacao.kind !== "inativo" && onTemporaryPassword && (
          <button type="button" className="secondary-button" onClick={onTemporaryPassword}>Gerar senha temporária</button>
        )}
      </div>

      {senhaGerada && (
        <div className="access-card-password" role="status">
          <span>Senha temporária:</span>
          <code>{senhaGerada}</code>
          <button type="button" className="secondary-button" onClick={copiar}>
            <Copy size={14} aria-hidden="true" /> Copiar senha
          </button>
          <small>
            {copia?.senha === senhaGerada && (copia.ok ? "Copiada. " : "Não foi possível copiar: anote à mão. ")}
            {senhaIncerta
              ? "Não foi possível confirmar se a troca foi aplicada: teste esta senha ou gere outra."
              : `Vale por ${VALIDADE_DA_SENHA_TEMPORARIA} e não será mostrada de novo. A troca será exigida na entrada.`}
          </small>
        </div>
      )}
    </section>
  );
}
