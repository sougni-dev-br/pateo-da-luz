// Dados fictícios dos testes de clientes (repositório público).
import type { AtividadeDoCliente, ClienteCompleto, ClienteDaLista, OpcoesDeCliente, PaginaDeClientes } from "../../../../api/customers";

export const opcoes = (): OpcoesDeCliente => ({ sources: [{ id: "o1", name: "Indicação" }], channels: ["TELEFONE", "WHATSAPP", "PRESENCIAL"] });

export const daLista = (o: Partial<ClienteDaLista> = {}): ClienteDaLista => ({
  id: "c1", name: "Cliente Teste", phone: "+5511900000001", isWhatsapp: true, city: "Cidade Exemplo", neighborhood: null,
  companyName: null, birthDay: 9, birthMonth: 12, tags: ["vip"], marketingConsent: true, source: { id: "o1", name: "Indicação" }, ...o,
});

export const pagina = (o: Partial<PaginaDeClientes> = {}): PaginaDeClientes => ({ total: 1, page: 1, pageSize: 30, items: [daLista()], ...o });

export const completo = (o: Partial<ClienteCompleto> = {}): ClienteCompleto => ({
  ...daLista({ marketingConsent: false }), secondaryPhone: null, email: "contato@exemplo.com", birthYear: null, notes: "Prefere a varanda",
  consentAt: null, consentChannel: null, anonymizedAt: null, createdAt: "2026-11-01T15:00:00.000Z", updatedAt: "2026-12-01T15:00:00.000Z",
  consentLog: [], ...o,
});

export const atividade = (o: Partial<AtividadeDoCliente> = {}): AtividadeDoCliente => ({
  summary: { reservations: 3, visits: 2, noShows: 1, firstVisit: "2026-10-02", lastVisit: "2026-11-20", totalConsumed: 480, ticketPerPerson: 60 },
  history: [{ id: "r1", code: "RES-2026-000001", date: "2026-11-20", shift: "JANTAR", status: "CONCLUIDA", typeName: "Mesa", people: 4, total: 240 }],
  ...o,
});

export const tudo = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
export const soVer = { view: true, create: false, edit: false, delete: false, approve: false, admin: false };
