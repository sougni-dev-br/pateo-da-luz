// Reservas & Eventos: funil comercial, orçamento, programação e parcelas.
import { request } from "./client";
import type { EtapaDoEvento, MotivoDePerda, SinalDaReserva, StatusDaReserva, Turno } from "./reservations";

export type ResumoDeEvento = {
  reservationId: string; code: string; date: string; shift: Turno; reservationStatus: StatusDaReserva;
  typeName: string; customerName: string; people: number;
};
/** `total` e `paid` só vêm para quem pode ver valores. */
export type EventoDaLista = ResumoDeEvento & {
  commercialStatus: EtapaDoEvento; packageName: string | null; responsibleName: string | null; finalGuests: number | null;
  guestConfirmDeadline: string | null; total?: number | null; paid?: number;
};
export type ListaDeEventos = { canSeeValues: boolean; truncated: boolean; items: EventoDaLista[]; withoutProposal: ResumoDeEvento[] };
export type FiltroDeEventos = { from?: string; to?: string; responsibleUserId?: string };

export type PrazoDeConvidados = ResumoDeEvento & { commercialStatus: EtapaDoEvento; deadline: string; overdue: boolean };
export type TipoDeParcela = "SINAL" | "PARCELA";
export type ParcelaEmAlerta = ResumoDeEvento & { installmentId: string; kind: TipoDeParcela; sequence: number; amount: number; dueDate: string; overdue: boolean };
/** `installments` nulo = sem permissão de valores; lista vazia = nada vencendo. */
export type AlertasDeEventos = { canSeeValues: boolean; guestDeadlines: PrazoDeConvidados[]; installments: ParcelaEmAlerta[] | null };

export type Responsavel = { id: string; name: string };
export type TipoDeItem = "CARDAPIO" | "EXTRA";
export type ItemDoEvento = { kind: TipoDeItem; dishId: string | null; description: string; quantity: number; unitPrice?: number | null; subtotal?: number | null };
export type Momento = { time: string; label: string };
export type PassagemDeEtapa = { fromStatus: EtapaDoEvento | null; toStatus: EtapaDoEvento; reason: string | null; userName: string | null; createdAt: string };
export type TotaisDoEvento = { billableGuests: number; packageAmount: number; extrasAmount: number; discountAmount: number; total: number | null };

export type Evento = {
  commercialStatus: EtapaDoEvento; lostReason: MotivoDePerda | null; lostNotes: string | null;
  packageName: string | null; menuDescription: string | null; minGuests: number | null; finalGuests: number | null;
  guestConfirmDeadline: string | null; responsibleUserId: string | null; responsibleName: string | null; documentUrl: string | null;
  updatedAt: string; nextStatuses: EtapaDoEvento[]; items: ItemDoEvento[]; schedule: Momento[]; history: PassagemDeEtapa[];
  pricePerPerson?: number | null; discountAmount?: number; totals?: TotaisDoEvento;
  /** Houve devolução ao cliente que não compareceu. Data, valor e observação só vêm com a permissão de valores. */
  hasRefund: boolean; refund?: DevolucaoDoEvento | null;
};

export type DevolucaoDoEvento = { date: string; amount: number; notes: string | null };
export type ReservaDoEvento = {
  id: string; code: string; date: string; shift: Turno; arrivalTime: string | null; status: StatusDaReserva;
  adults: number; childrenPaid: number; childrenFree: number; actualPeople: number | null; expectedPeople: number;
  typeName: string; isEventType: boolean; areaName: string | null;
  customer: { id: string; name: string; phone: string | null; isWhatsapp: boolean; anonymized: boolean };
};
export type FichaDoEvento = { canSeeValues: boolean; reservation: ReservaDoEvento; event: Evento | null };

/** Preço e desconto só são enviados por quem edita valores: sem as chaves, o que está gravado fica. */
export type DadosDoEvento = {
  updatedAt: string | null; packageName: string | null; menuDescription: string | null; minGuests: number | null;
  guestConfirmDeadline: string | null; finalGuests: number | null; responsibleUserId: string | null; documentUrl: string | null;
  pricePerPerson?: number | null; discountAmount?: number;
};
export type ItemParaSalvar = { kind: TipoDeItem; dishId: string | null; description: string | null; quantity: number; unitPrice: number | null };
export type MudancaDeEtapa = { updatedAt: string; status: EtapaDoEvento; lostReason?: MotivoDePerda; notes?: string | null };

export type StatusDaParcela = "PENDENTE" | "PAGO" | "CANCELADO";
export type Parcela = {
  id: string; kind: TipoDeParcela; sequence: number; amount: number; dueDate: string; paidDate: string | null; status: StatusDaParcela;
  overdue: boolean; paymentMethodId: string | null; paymentMethodName: string | null; notes: string | null; updatedAt: string;
};
export type ParcelasDoEvento = {
  eventUpdatedAt: string;
  totals: { total: number | null; scheduled: number; paid: number; balance: number | null; unscheduled: number | null };
  /** Sinal anotado na própria reserva: já entra nos totais. */
  reservationDeposit: SinalDaReserva | null;
  paymentMethods: Array<{ id: string; name: string }>;
  items: Parcela[];
};
export type DadosDaParcela = { kind: TipoDeParcela; amount: number; dueDate: string; notes: string | null };

const comoJson = (method: "POST" | "PUT" | "DELETE", corpo: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
});
const doEvento = (reservationId: string, resto = "") => `/reservation-events/${encodeURIComponent(reservationId)}${resto}`;
const daParcela = (reservationId: string, id: string, resto = "") => doEvento(reservationId, `/installments/${encodeURIComponent(id)}${resto}`);

export function getEventos(filtro: FiltroDeEventos, signal?: AbortSignal) {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(filtro)) if (valor) busca.set(chave, valor);
  const consulta = busca.toString();
  return request<ListaDeEventos>(`/reservation-events${consulta ? `?${consulta}` : ""}`, { signal });
}

export const getAlertasDeEventos = (signal?: AbortSignal) => request<AlertasDeEventos>("/reservation-events/alerts", { signal });
export const getResponsaveis = () => request<{ items: Responsavel[] }>("/reservation-events/users");
export const getEvento = (id: string, signal?: AbortSignal) => request<FichaDoEvento>(doEvento(id), { signal });

export const salvarEvento = (id: string, dados: DadosDoEvento) => request<FichaDoEvento>(doEvento(id), comoJson("PUT", dados));
export const salvarItensDoEvento = (id: string, dados: { updatedAt: string; items: ItemParaSalvar[] }) =>
  request<FichaDoEvento>(doEvento(id, "/items"), comoJson("PUT", dados));
export const salvarProgramacao = (id: string, dados: { updatedAt: string; items: Momento[] }) =>
  request<FichaDoEvento>(doEvento(id, "/schedule"), comoJson("PUT", dados));
export const mudarEtapa = (id: string, dados: MudancaDeEtapa) => request<FichaDoEvento>(doEvento(id, "/status"), comoJson("POST", dados));

export const registrarDevolucao = (id: string, dados: { updatedAt: string; refund: DevolucaoDoEvento | null }) =>
  request<FichaDoEvento>(doEvento(id, "/refund"), comoJson("PUT", dados));
export const getParcelas = (id: string, signal?: AbortSignal) => request<ParcelasDoEvento>(doEvento(id, "/installments"), { signal });
export const lancarParcela = (id: string, dados: DadosDaParcela & { eventUpdatedAt: string }) =>
  request<ParcelasDoEvento>(doEvento(id, "/installments"), comoJson("POST", dados));
export const alterarParcela = (id: string, parcelaId: string, dados: DadosDaParcela & { updatedAt: string }) =>
  request<ParcelasDoEvento>(daParcela(id, parcelaId), comoJson("PUT", dados));
export const pagarParcela = (id: string, parcelaId: string, dados: { updatedAt: string; paidDate: string; paymentMethodId: string | null }) =>
  request<ParcelasDoEvento>(daParcela(id, parcelaId, "/payment"), comoJson("POST", dados));
export const estornarParcela = (id: string, parcelaId: string, updatedAt: string) =>
  request<ParcelasDoEvento>(daParcela(id, parcelaId, "/reverse"), comoJson("POST", { updatedAt }));
export const cancelarParcela = (id: string, parcelaId: string, updatedAt: string) =>
  request<ParcelasDoEvento>(daParcela(id, parcelaId), comoJson("DELETE", { updatedAt }));
