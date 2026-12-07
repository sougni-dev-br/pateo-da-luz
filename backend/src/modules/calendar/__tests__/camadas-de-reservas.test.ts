// Camadas Reservas e Prazos do Calendário. Dados sempre fictícios (repositório público).
import express from "express";
import "express-async-errors";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const lista = () => ({ findMany: vi.fn(), findUnique: vi.fn() });
  const prisma = { reservationArea: lista(), calendarNote: lista(), calendarDate: lista(), reservation: lista(), reservationEvent: lista(), reservationEventInstallment: lista(), reservationSettings: lista(), $queryRaw: vi.fn() };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({ getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1") }));

import { prisma } from "../../../config/database.js";
import { requireMenuAccess } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { calendarioRouter } from "../calendario.routes.js";
import { dia } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(requireMenuAccess);
app.use("/calendario", calendarioRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const entrarComo = (role: string, menus: string[] = []) => {
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", email: "o@x", role, mustChangePassword: false } as never);
  db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission")
    ? menus.map((menuId) => ({ menuId, accessLevel: "NONE", canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false }))
    : []));
};

const reserva = (campos: Record<string, unknown> = {}) => ({
  id: "r1", date: dia("2026-12-10"), shift: "JANTAR", status: "CONFIRMADA", arrivalTime: "20:00", adults: 3, childrenPaid: 1, childrenFree: 0,
  actualPeople: null, areaId: "a1", area: { name: "Varanda" }, customer: { name: "Cliente Exemplo" }, type: { name: "Mesa", color: "#2F5F98" }, event: null, ...campos,
});
const comCliente = { id: "r2", date: dia("2026-12-20"), customer: { name: "Cliente Evento" }, type: { name: "Evento", color: "#7A3E9D" } };
const convidados = { id: "ev1", guestConfirmDeadline: dia("2026-12-12"), reservation: comCliente };
const parcela = { id: "p1", kind: "PARCELA", sequence: 2, amount: 1234.56, dueDate: dia("2026-12-01"), event: { reservation: comCliente } };

type Item = Record<string, unknown> & { origem: string };
type Corpo = { itens: Item[]; fontes: Array<{ camada: string; estado: string }>; alertas: Array<{ data: string; tipo: string; mensagem: string }> };
const ver = async (camadas = "reservas,prazos") => (await request(app).get(`/calendario?inicio=2026-12-01&fim=2026-12-31&camadas=${camadas}`).expect(200)).body as Corpo;
const estados = (c: Corpo) => Object.fromEntries(c.fontes.map((f) => [f.camada, f.estado]));
const daOrigem = (c: Corpo, origem: string) => c.itens.filter((i) => i.origem === origem);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-08T15:00:00Z") });
  entrarComo("ADMIN");
  db.reservation.findMany.mockResolvedValue([]);
  db.reservationEvent.findMany.mockResolvedValue([]);
  db.reservationEventInstallment.findMany.mockResolvedValue([]);
  db.reservationSettings.findUnique.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

describe("camada Reservas", () => {
  test("a reserva vem com cliente, tipo, pessoas, turno, hora, ambiente e link", async () => {
    db.reservation.findMany.mockResolvedValue([reserva()]);
    const [item] = daOrigem(await ver(), "reservas");
    expect(item).toMatchObject({
      id: "reservas:r1", tipo: "reserva", titulo: "Cliente Exemplo · Mesa · 4 pessoas", inicio: "2026-12-10T20:00", fim: "2026-12-10",
      diaInteiro: false, turno: "JANTAR", ambiente: "a1", ambienteNome: "Varanda", pessoas: 4, status: "CONFIRMADA", cor: "#2F5F98", linkOrigem: "/reservas/r1", sensivel: true,
    });
  });

  test("consulta só o período, sem canceladas nem não comparecimento, e não pede telefone nem valores", async () => {
    await ver();
    const [{ where, select }] = db.reservation.findMany.mock.lastCall;
    expect(where).toEqual({ date: { gte: dia("2026-12-01"), lte: dia("2026-12-31") }, status: { in: ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA"] } });
    expect(JSON.stringify(select)).not.toMatch(/phone|deposit|amount|price|notes/i);
  });

  test("usa o número de quem chegou e o singular", async () => {
    db.reservation.findMany.mockResolvedValue([reserva({ actualPeople: 1, arrivalTime: null })]);
    const [item] = daOrigem(await ver(), "reservas");
    expect(item).toMatchObject({ titulo: "Cliente Exemplo · Mesa · 1 pessoa", pessoas: 1, inicio: "2026-12-10", diaInteiro: true });
  });

  test("evento perdido fica de fora; em orçamento não ocupa o ambiente", async () => {
    db.reservation.findMany.mockResolvedValue([
      reserva({ id: "perdido", event: { commercialStatus: "PERDIDO" } }),
      reserva({ id: "orcamento", event: { commercialStatus: "ORCAMENTO" } }),
      reserva({ id: "comum" }),
    ]);
    const corpo = await ver();
    expect(daOrigem(corpo, "reservas").map((i) => i.id)).toEqual(["reservas:orcamento", "reservas:comum"]);
    expect(daOrigem(corpo, "reservas")[0]).toMatchObject({ tipo: "evento_fechado", status: "ORCAMENTO", bloqueiaAmbiente: false });
    expect(corpo.alertas.filter((a) => a.tipo === "evento_x_reserva")).toEqual([]);
  });

  test.each(["APROVADO", "CONTRATO_ASSINADO", "REALIZADO"])("evento %s ocupa o ambiente e acusa a reserva no mesmo turno", async (etapa) => {
    db.reservation.findMany.mockResolvedValue([reserva({ id: "ev", event: { commercialStatus: etapa } }), reserva()]);
    const corpo = await ver();
    expect(daOrigem(corpo, "reservas")[0]).toMatchObject({ tipo: "evento_fechado", bloqueiaAmbiente: true });
    expect(corpo.alertas).toEqual([expect.objectContaining({ tipo: "evento_x_reserva", data: "2026-12-10" })]);
  });

  test("sem permissão de ver Reservas a camada avisa e nada é consultado", async () => {
    entrarComo("VISUALIZACAO", ["calendar"]);
    const corpo = await ver();
    expect(estados(corpo)).toEqual({ reservas: "sem_permissao", prazos: "sem_permissao" });
    expect(db.reservation.findMany).not.toHaveBeenCalled();
    expect(db.reservationEvent.findMany).not.toHaveBeenCalled();
  });
});

describe("camada Prazos", () => {
  beforeEach(() => {
    db.reservationEvent.findMany.mockResolvedValue([convidados]);
    db.reservationEventInstallment.findMany.mockResolvedValue([parcela]);
  });

  test("prazo de convidados e parcela, sem o valor", async () => {
    const corpo = await ver();
    expect(daOrigem(corpo, "prazos")).toEqual([
      expect.objectContaining({ id: "prazos:parcela:p1", tipo: "prazo", titulo: "Parcela 2 a receber · Cliente Evento", inicio: "2026-12-01", status: "ATRASADO", linkOrigem: "/reservas/r2", sensivel: true }),
      expect.objectContaining({ id: "prazos:convidados:ev1", tipo: "prazo", titulo: "Confirmar convidados · Cliente Evento", inicio: "2026-12-12", status: null }),
    ]);
    expect(JSON.stringify(corpo)).not.toContain("1234");
    expect(JSON.stringify(db.reservationEventInstallment.findMany.mock.lastCall[0].select)).not.toContain("amount");
  });

  test("o sinal tem nome próprio", async () => {
    db.reservationEventInstallment.findMany.mockResolvedValue([{ ...parcela, kind: "SINAL" }]);
    expect(daOrigem(await ver(), "prazos")[0]).toMatchObject({ titulo: "Sinal a receber · Cliente Evento" });
  });

  test("sem permissão de valores as parcelas nem são consultadas", async () => {
    entrarComo("VISUALIZACAO", ["calendar", "reservation-events"]);
    const corpo = await ver();
    expect(estados(corpo)).toEqual({ reservas: "sem_permissao", prazos: "ok" });
    expect(db.reservationEventInstallment.findMany).not.toHaveBeenCalled();
    // Sem acesso a Reservas, o link levaria a uma tela bloqueada.
    expect(daOrigem(corpo, "prazos")).toEqual([expect.objectContaining({ id: "prazos:convidados:ev1", linkOrigem: null })]);
  });

  test("com a permissão de valores as parcelas aparecem", async () => {
    entrarComo("VISUALIZACAO", ["calendar", "reservation-events", "reservation-events-values"]);
    expect(daOrigem(await ver(), "prazos")).toHaveLength(2);
  });

  test("vencido e dentro da antecedência viram alerta", async () => {
    const corpo = await ver();
    expect(corpo.alertas).toEqual([
      expect.objectContaining({ data: "2026-12-01", tipo: "prazo_vencido", mensagem: "Parcela 2 a receber · Cliente Evento: venceu há 7 dias." }),
      expect.objectContaining({ data: "2026-12-12", tipo: "prazo_proximo", mensagem: "Confirmar convidados · Cliente Evento: vence em 4 dias." }),
    ]);
  });

  test("fora da antecedência configurada não há alerta", async () => {
    db.reservationSettings.findUnique.mockResolvedValue({ guestDeadlineAlertDays: 3, installmentAlertDays: 7 });
    expect((await ver()).alertas.filter((a) => a.tipo === "prazo_proximo")).toEqual([]);
  });

  test.each([["2026-12-08", "vence hoje."], ["2026-12-09", "vence amanhã."]])("prazo em %s: %s", async (data, fim) => {
    db.reservationEventInstallment.findMany.mockResolvedValue([]);
    db.reservationEvent.findMany.mockResolvedValue([{ ...convidados, guestConfirmDeadline: dia(data) }]);
    expect((await ver()).alertas[0].mensagem).toBe(`Confirmar convidados · Cliente Evento: ${fim}`);
  });

  test("só entra o que ainda está em aberto, dentro do período", async () => {
    await ver();
    expect(db.reservationEvent.findMany.mock.lastCall[0].where).toEqual({
      finalGuests: null, guestConfirmDeadline: { gte: dia("2026-12-01"), lte: dia("2026-12-31") },
      commercialStatus: { notIn: ["PERDIDO", "REALIZADO"] }, reservation: { status: { in: ["PRE_RESERVA", "CONFIRMADA"] } },
    });
    expect(db.reservationEventInstallment.findMany.mock.lastCall[0].where).toEqual({
      status: "PENDENTE", dueDate: { gte: dia("2026-12-01"), lte: dia("2026-12-31") }, event: { commercialStatus: { not: "PERDIDO" } },
    });
  });
});

describe("evento ainda não aprovado continua sendo uma reserva", () => {
  const aprovado = reserva({ id: "ap", event: { commercialStatus: "APROVADO" } });

  test.each(["ORCAMENTO", "ORCAMENTO_ENVIADO"])("em %s, com reserva confirmada, entra no conflito do ambiente", async (etapa) => {
    db.reservation.findMany.mockResolvedValue([aprovado, reserva({ id: "orc", event: { commercialStatus: etapa } })]);
    expect((await ver()).alertas).toEqual([expect.objectContaining({ tipo: "evento_x_reserva", itens: ["reservas:ap", "reservas:orc"] })]);
  });

  test("evento em pré-reserva para amanhã avisa que falta confirmar", async () => {
    db.reservation.findMany.mockResolvedValue([reserva({ date: dia("2026-12-09"), status: "PRE_RESERVA", event: { commercialStatus: "APROVADO" } })]);
    expect((await ver()).alertas.map((a) => a.tipo)).toEqual(["pre_reserva_proxima"]);
  });
});

describe("parcelas escondidas por permissão são ditas", () => {
  test("a camada Prazos explica por que não há parcelas", async () => {
    entrarComo("VISUALIZACAO", ["calendar", "reservation-events"]);
    expect((await ver()).fontes.find((f) => f.camada === "prazos")).toEqual({ camada: "prazos", estado: "ok", motivo: "Parcelas não exibidas: sem permissão para ver os valores de eventos." });
  });

  test("quem vê os valores não recebe ressalva", async () => {
    expect((await ver()).fontes.find((f) => f.camada === "prazos")).toEqual({ camada: "prazos", estado: "ok" });
  });
});

describe("anotação com ambiente", () => {
  const nota = {
    id: "n1", title: "Dedetização", description: null, categoryId: "c1", category: { id: "c1", name: "Bloqueio", color: "#2F5F98", icon: "bell", effect: "BLOQUEIO_AMBIENTE" },
    startDate: dia("2026-12-10"), endDate: dia("2026-12-10"), allDay: true, startTime: null, endTime: null, shift: "DIA_TODO", areaId: "a1",
    priority: "NORMAL", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, showOnBoard: false, doneAt: null, completions: [], createdById: "u1", visibility: "PUBLICA",
  };
  beforeEach(() => db.calendarNote.findMany.mockResolvedValue([nota]));

  test("leva o nome do ambiente e acusa a reserva no lugar bloqueado", async () => {
    db.reservationArea.findMany.mockResolvedValue([{ id: "a1", name: "Varanda", isActive: true }]);
    db.reservation.findMany.mockResolvedValue([reserva()]);
    const corpo = await ver("anotacoes,reservas");
    expect(daOrigem(corpo, "anotacoes")[0]).toMatchObject({ ambiente: "a1", ambienteNome: "Varanda" });
    expect(corpo.alertas.map((a) => a.tipo)).toEqual(["ambiente_bloqueado"]);
  });

  test("falha ao ler os ambientes não derruba o calendário", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.reservationArea.findMany.mockRejectedValue(new Error("fora do ar"));
    expect(daOrigem(await ver("anotacoes"), "anotacoes")).toHaveLength(1);
  });
});
