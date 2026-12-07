// Eventos: rótulos, tons e regras de exibição comuns à lista e ao evento.
import type { Parcela, TipoDeParcela } from "../../../api/reservationEvents";
import { ETAPAS_DO_EVENTO, type EtapaDoEvento } from "../../../api/reservations";
import type { StatusTone } from "../../../design-system";

export const ETAPA: Record<EtapaDoEvento, { rotulo: string; tom: StatusTone }> = {
  ORCAMENTO: { rotulo: "Orçamento", tom: "warning" },
  ORCAMENTO_ENVIADO: { rotulo: "Orçamento enviado", tom: "info" },
  APROVADO: { rotulo: "Aprovado", tom: "success" },
  CONTRATO_ASSINADO: { rotulo: "Contrato assinado", tom: "success" },
  REALIZADO: { rotulo: "Realizado", tom: "neutral" },
  PERDIDO: { rotulo: "Perdido", tom: "danger" },
};

export const lerEtapa = (valor: string | null): EtapaDoEvento | "" =>
  ETAPAS_DO_EVENTO.includes(valor as EtapaDoEvento) ? (valor as EtapaDoEvento) : "";

export const nomeDaParcela = (kind: TipoDeParcela, sequencia: number) => (kind === "SINAL" ? "Sinal" : `Parcela ${sequencia}`);

export const SITUACAO_DA_PARCELA = (p: Parcela): { rotulo: string; tom: StatusTone } => {
  if (p.status === "PAGO") return { rotulo: "Paga", tom: "success" };
  if (p.status === "CANCELADO") return { rotulo: "Cancelada", tom: "neutral" };
  return p.overdue ? { rotulo: "Atrasada", tom: "danger" } : { rotulo: "Pendente", tom: "warning" };
};

/** Só http e https viram link: um "javascript:" rodaria na sessão de quem clicasse. */
export const linkSeguro = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

export const SEM_VER_EVENTOS = "Você não tem permissão para ver eventos. Peça acesso ao administrador.";
export const enderecoDoEvento = (reservationId: string) => `/reservas/eventos/${encodeURIComponent(reservationId)}`;
