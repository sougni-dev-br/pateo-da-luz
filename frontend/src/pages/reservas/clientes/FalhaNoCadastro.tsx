import { Link } from "react-router-dom";

import { Alert } from "../../../design-system";
import type { FalhaDeGravacao } from "../useGravacao";

/** Recusa do servidor; quando o telefone já é de alguém, leva à ficha certa. */
export function FalhaNoCadastro({ falha }: { falha: FalhaDeGravacao | null }) {
  if (!falha) return null;
  return (
    <>
      <Alert tone="error" role="alert">{falha.mensagem}</Alert>
      {falha.existente && (
        <Link className="rs-abrir" to={`/reservas/clientes/${encodeURIComponent(falha.existente.id)}`}
          onClick={(e) => { if (!window.confirm("Sair e perder o que foi preenchido?")) e.preventDefault(); }}>
          Abrir a ficha de {falha.existente.name}
        </Link>
      )}
    </>
  );
}
