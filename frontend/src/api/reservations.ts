// Reservas & Eventos: agenda, cadastro rápido e configurações.
import { request } from "./client";

export const TURNOS = ["ALMOCO", "HAPPY_HOUR", "JANTAR"] as const;
export const STATUS_DA_RESERVA = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA", "CANCELADA", "NO_SHOW"] as const;

export type Turno = (typeof TURNOS)[number];
export type StatusDaReserva = (typeof STATUS_DA_RESERVA)[number];
export type Canal = "TELEFONE" | "WHATSAPP" | "INSTAGRAM" | "PRESENCIAL" | "SITE" | "OUTRO";

export type TipoDeReserva = {
  id: string; name: string; color: string; isEvent: boolean; defaultShift: Turno | null; isActive: boolean; sortOrder: number;
};
export type Ambiente = { id: string; name: string; capacity: number | null; isActive: boolean; sortOrder: number };
export type Origem = { id: string; name: string; isActive: boolean; sortOrder: number };
export type TurnoConfigurado = { shift: Turno; capacity: number | null; startTime: string | null; endTime: string | null };
export type RegrasDeReserva = {
  childFreeMaxAge: number | null; childPaidMaxAge: number | null; occupancyWarningPct: number;
  guestDeadlineAlertDays: number; installmentAlertDays: number;
};
export type ConfiguracaoDeReservas = {
  types: TipoDeReserva[]; areas: Ambiente[]; sources: Origem[]; shifts: TurnoConfigurado[]; channels: Canal[]; settings: Partial<RegrasDeReserva>;
};

export type Comanda = "INDIVIDUAL" | "UNICA";
/** Sinal já recebido: só registro, não vira lançamento financeiro. */
export type Sinal = { amount: number; date: string; paymentMethodId: string; notes: string | null };
export type SinalDaReserva = Omit<Sinal, "paymentMethodId"> & { paymentMethodId: string | null; methodLabel: string | null };
export type OpcoesDeReserva = ConfiguracaoDeReservas & { paymentMethods: Array<{ id: string; name: string }> };

export type ReservaDaAgenda = {
  id: string; code: string; date: string; shift: Turno; arrivalTime: string | null; status: StatusDaReserva;
  adults: number; childrenPaid: number; childrenFree: number; actualPeople: number | null; expectedPeople: number;
  tables: string | null; occasion: string | null; notes: string | null; dietaryRestrictions: string | null;
  needsHighChair: boolean; needsAccessibility: boolean; bringsCake: boolean; needsDecoration: boolean;
  billingMode: Comanda | null; courtesyPeople: number; courtesyNotes: string | null; deposit: SinalDaReserva | null;
  /** Reserva com evento e usuário sem a permissão de valores: o servidor não manda o sinal. */
  depositHidden?: boolean;
  type: { id: string; name: string; color: string; isEvent: boolean };
  area: { id: string; name: string } | null;
  customer: { id: string; name: string; phone: string | null; isWhatsapp: boolean; anonymized: boolean };
};
export type NivelDeLotacao = "OK" | "WARNING" | "FULL";
export type LotacaoDoTurno = {
  date: string; shift: Turno; people: number; preReservationPeople: number; reservations: number;
  capacity: number | null; level: NivelDeLotacao | null;
};
export type Agenda = { items: ReservaDaAgenda[]; occupancy: LotacaoDoTurno[] };
export type FiltroDaAgenda = { from: string; to: string; shift?: Turno; status?: StatusDaReserva; typeId?: string };

export type NovaReserva = {
  clientRequestId: string;
  customerId?: string;
  customer?: { phone: string; name?: string; isWhatsapp?: boolean; sourceId?: string | null };
  typeId: string; date: string; shift: Turno; adults: number; childrenPaid: number; childrenFree: number;
  arrivalTime?: string | null; areaId?: string | null; channel?: Canal | null; notes?: string | null;
  billingMode?: Comanda | null; courtesyPeople?: number; courtesyNotes?: string | null; deposit?: Sinal | null;
};
export type ReservaCriada = { id: string; code: string; date: string; customer?: { name: string } };
export type ClienteDoTelefone = { phone: string; customer: { id: string; name: string; isWhatsapp: boolean } | null };

export const MOTIVOS_DE_PERDA = ["PRECO", "DATA", "CONCORRENTE", "DESISTENCIA", "OUTRO"] as const;
export type MotivoDePerda = (typeof MOTIVOS_DE_PERDA)[number];
export const ETAPAS_DO_EVENTO = ["ORCAMENTO", "ORCAMENTO_ENVIADO", "APROVADO", "CONTRATO_ASSINADO", "REALIZADO", "PERDIDO"] as const;
export type EtapaDoEvento = (typeof ETAPAS_DO_EVENTO)[number];

export type ItemConsumido = { dishId: string | null; description: string; quantity: number; unitPrice: number; subtotal: number };
export type PagamentoDoConsumo = { paymentMethodId: string | null; methodLabel: string; amount: number };
export type ConsumoDaMesa = {
  items: ItemConsumido[]; payments: PagamentoDoConsumo[]; total: number;
  /** Sinal já recebido: abate o que falta receber, sem ser pagamento do fechamento. */
  /** Nulos quando o sinal está oculto. */
  deposit: number | null; paidTotal: number; difference: number | null; perPerson: number | null; pdvSaleRef: string | null;
};
export type PassagemDeStatus = { fromStatus: StatusDaReserva | null; toStatus: StatusDaReserva; reason: string | null; userName: string | null; createdAt: string };
export type FichaDaReserva = ReservaDaAgenda & {
  channel: Canal | null; onSiteContactName: string | null; onSiteContactPhone: string | null;
  arrivedAt: string | null; confirmedAt: string | null; cancelReason: string | null; createdAt: string; updatedAt: string;
  eventStatus: EtapaDoEvento | null; consumption: ConsumoDaMesa; createdByName: string | null; confirmedByName: string | null;
  nextStatuses: StatusDaReserva[]; undoTo: StatusDaReserva | null; history: PassagemDeStatus[];
};

export type MudancaDeStatus = { status: "CONFIRMADA" | "CONCLUIDA" | "CANCELADA" | "NO_SHOW"; reason?: string; lostReason?: MotivoDePerda };
export type EdicaoDeReserva = {
  typeId: string; date: string; shift: Turno; arrivalTime: string | null; adults: number; childrenPaid: number; childrenFree: number;
  areaId: string | null; tables: string | null; channel: Canal | null; occasion: string | null;
  onSiteContactName: string | null; onSiteContactPhone: string | null; dietaryRestrictions: string | null;
  needsHighChair: boolean; needsAccessibility: boolean; bringsCake: boolean; needsDecoration: boolean; notes: string | null;
  billingMode: Comanda | null; courtesyPeople: number; courtesyNotes: string | null; deposit: Sinal | null; updatedAt: string;
  /** O formulário não recebeu o sinal: o servidor mantém o gravado. */
  keepDeposit?: true;
};
export type ConsumoParaSalvar = {
  updatedAt: string; pdvSaleRef: string | null;
  items: Array<{ dishId: string | null; description: string | null; quantity: number; unitPrice: number }>;
  payments: Array<{ paymentMethodId: string | null; methodLabel: string | null; amount: number }>;
};
export type PratoEncontrado = { id: string; name: string; price: number | null };

export type Cadastro = "types" | "areas" | "sources";
export type ItemDeCadastro = {
  name: string; isActive: boolean; sortOrder: number;
  color?: string; isEvent?: boolean; defaultShift?: Turno | null; capacity?: number | null;
};

const comoJson = (method: "POST" | "PUT", corpo: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
});

export const getOpcoesDeReserva = () => request<OpcoesDeReserva>("/reservations/options");
export const getConfiguracaoDeReservas = () => request<ConfiguracaoDeReservas>("/reservations/settings");

export function salvarRegrasDeReserva(regras: RegrasDeReserva & { shifts: TurnoConfigurado[] }) {
  return request<ConfiguracaoDeReservas>("/reservations/settings", comoJson("PUT", regras));
}

export function salvarItemDeCadastro(cadastro: Cadastro, dados: ItemDeCadastro, id?: string) {
  const caminho = `/reservations/${cadastro}${id ? `/${encodeURIComponent(id)}` : ""}`;
  return request<{ id: string }>(caminho, comoJson(id ? "PUT" : "POST", dados));
}

export function getAgendaDeReservas(filtro: FiltroDaAgenda, signal?: AbortSignal) {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(filtro)) if (valor) busca.set(chave, valor);
  return request<Agenda>(`/reservations/agenda?${busca.toString()}`, { signal });
}

/** Em POST: o telefone não pode ficar no log de endereços. */
export const buscarClientePeloTelefone = (phone: string) =>
  request<ClienteDoTelefone>("/reservations/customer-lookup", comoJson("POST", { phone }));

export const criarReserva = (dados: NovaReserva) => request<ReservaCriada>("/reservations", comoJson("POST", dados));

const daReserva = (id: string, resto = "") => `/reservations/${encodeURIComponent(id)}${resto}`;

export const getReserva = (id: string, signal?: AbortSignal) => request<FichaDaReserva>(daReserva(id), { signal });
export const mudarStatus = (id: string, dados: MudancaDeStatus) => request<FichaDaReserva>(daReserva(id, "/status"), comoJson("POST", dados));
export const fazerCheckIn = (id: string, dados: { actualPeople?: number }) => request<FichaDaReserva>(daReserva(id, "/check-in"), comoJson("POST", dados));
export const desfazerStatus = (id: string, dados: { from: StatusDaReserva; reason: string }) =>
  request<FichaDaReserva>(daReserva(id, "/undo-status"), comoJson("POST", dados));
export const editarReserva = (id: string, dados: EdicaoDeReserva) => request<FichaDaReserva>(daReserva(id), comoJson("PUT", dados));
export const salvarConsumo = (id: string, dados: ConsumoParaSalvar) => request<FichaDaReserva>(daReserva(id, "/consumption"), comoJson("PUT", dados));
export const buscarPratos = (q: string, signal?: AbortSignal) =>
  request<{ items: PratoEncontrado[] }>(`/reservations/dish-search?${new URLSearchParams({ q })}`, { signal });
