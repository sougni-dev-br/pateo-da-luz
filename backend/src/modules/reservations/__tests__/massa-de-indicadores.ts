import { d, doCardapio, extra } from "../../reservation-events/__tests__/apoio.js";

// Dados fictícios (repositório público). Os totais esperados estão nos testes de indicadores.
const buffet = { id: "t1", name: "Buffet Livre" };
const festa = { id: "t2", name: "Confraternização" };
const semOrigem = { source: null };

type Extra = Record<string, unknown>;
const r = (date: string, status: string, resto: Extra = {}) => ({
  date: new Date(`${date}T00:00:00Z`), status, adults: 4, childrenPaid: 0, childrenFree: 0, courtesyPeople: 0, actualPeople: null,
  channel: null, type: buffet, customer: semOrigem, consumptionItems: [], event: null, ...resto,
});
const evento = (commercialStatus: string, resto: Extra = {}) => ({
  commercialStatus, lostReason: null, pricePerPerson: null, discountAmount: d(0), minGuests: null, finalGuests: null, items: [], ...resto,
});

export const INDICADORES = [
  r("2026-10-01", "CONCLUIDA", { childrenPaid: 1, childrenFree: 1, actualPeople: 5, channel: "WHATSAPP", customer: { source: { id: "s1", name: "Instagram" } }, consumptionItems: [{ subtotal: d("200.00") }, { subtotal: d("100.00") }] }),
  r("2026-10-05", "CHEGOU", { actualPeople: 3 }),
  r("2026-10-06", "NO_SHOW"),
  r("2026-09-20", "CANCELADA"),
  r("2026-11-02", "CONFIRMADA", { type: festa, event: evento("ORCAMENTO_ENVIADO") }),
  r("2026-11-10", "CONFIRMADA", { type: festa, adults: 20, childrenPaid: 2, event: evento("CONTRATO_ASSINADO", { pricePerPerson: d("100.00"), discountAmount: d("50.00"), minGuests: 30, items: [doCardapio, extra] }) }),
  r("2026-10-07", "CONCLUIDA", { type: festa, actualPeople: 10, consumptionItems: [{ subtotal: d("700.00") }], event: evento("REALIZADO") }),
  r("2026-09-21", "CANCELADA", { type: festa, event: evento("PERDIDO", { lostReason: "PRECO" }) }),
  r("2026-11-15", "CONFIRMADA", { type: festa, event: evento("APROVADO") }),
];
