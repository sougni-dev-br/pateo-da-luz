// Reservas & Eventos: base de clientes (dados pessoais, LGPD).
import { request, requestBlob } from "./client";
import type { Canal, StatusDaReserva, Turno } from "./reservations";

export type OrigemDoCliente = { id: string; name: string };
export type OpcoesDeCliente = { sources: OrigemDoCliente[]; channels: Canal[] };

export type ClienteDaLista = {
  id: string; name: string; phone: string | null; isWhatsapp: boolean; city: string | null; neighborhood: string | null;
  companyName: string | null; birthDay: number | null; birthMonth: number | null; tags: string[]; marketingConsent: boolean;
  source: OrigemDoCliente | null;
};
export type ProvaDeConsentimento = { granted: boolean; channel: Canal; userName: string | null; createdAt: string };
export type CadastroDoCliente = ClienteDaLista & {
  secondaryPhone: string | null; email: string | null; birthYear: number | null; notes: string | null;
  consentAt: string | null; consentChannel: Canal | null; anonymizedAt: string | null; createdAt: string; updatedAt: string;
};
export type ClienteCompleto = CadastroDoCliente & { consentLog: ProvaDeConsentimento[] };

export type ResumoDoCliente = {
  reservations: number; visits: number; noShows: number; firstVisit: string | null; lastVisit: string | null;
  totalConsumed: number; ticketPerPerson: number | null;
};
export type ReservaNoHistorico = {
  id: string; code: string; date: string; shift: Turno; status: StatusDaReserva; typeName: string; people: number; total: number | null;
};
export type AtividadeDoCliente = { summary: ResumoDoCliente; history: ReservaNoHistorico[] };

export type BuscaDeClientes = {
  q?: string; tag?: string; sourceId?: string; birthMonth?: number; consent?: boolean; inactiveDays?: number; withNoShow?: boolean;
  page: number; pageSize: number;
};
/** Sem consentimento (o servidor só exporta quem autorizou) e sem paginação. */
export type FiltroDaExportacao = Omit<BuscaDeClientes, "consent" | "page" | "pageSize">;
export type PaginaDeClientes = { total: number; page: number; pageSize: number; items: ClienteDaLista[] };

export type DadosDoCliente = {
  name: string; phone: string; isWhatsapp: boolean; secondaryPhone: string | null; email: string | null;
  birthDay: number | null; birthMonth: number | null; birthYear: number | null; city: string | null; neighborhood: string | null;
  sourceId: string | null; tags: string[]; companyName: string | null; notes: string | null;
};
export type NovoCliente = DadosDoCliente & { marketingConsent: boolean; consentChannel: Canal | null };

const comoJson = (method: "POST" | "PUT", corpo: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
});
const doCliente = (id: string, resto = "") => `/customers/${encodeURIComponent(id)}${resto}`;

export const getOpcoesDeCliente = () => request<OpcoesDeCliente>("/customers/options");
/** Em POST: nome e telefone buscados não podem ficar no log de endereços. */
export const buscarClientes = (busca: BuscaDeClientes, signal?: AbortSignal) =>
  request<PaginaDeClientes>("/customers/search", { ...comoJson("POST", busca), signal });
/** Em POST pelo mesmo motivo da busca. */
export const exportarClientes = (filtro: FiltroDaExportacao) => requestBlob("/customers/export", comoJson("POST", filtro));
export const getCliente = (id: string, signal?: AbortSignal) => request<ClienteCompleto>(doCliente(id), { signal });
export const getAtividadeDoCliente = (id: string, signal?: AbortSignal) => request<AtividadeDoCliente>(doCliente(id, "/activity"), { signal });
export const criarCliente = (dados: NovoCliente) => request<CadastroDoCliente>("/customers", comoJson("POST", dados));
/** Devolve o cadastro sem o registro de consentimento: quem chama relê a ficha. */
export const editarCliente = (id: string, dados: DadosDoCliente & { updatedAt: string }) =>
  request<CadastroDoCliente>(doCliente(id), comoJson("PUT", dados));
export const registrarConsentimento = (id: string, dados: { granted: boolean; channel: Canal }) =>
  request<ClienteCompleto>(doCliente(id, "/consent"), comoJson("PUT", dados));
export const anonimizarCliente = (id: string) => request<ClienteCompleto>(doCliente(id, "/anonymize"), comoJson("POST", { confirm: true }));
