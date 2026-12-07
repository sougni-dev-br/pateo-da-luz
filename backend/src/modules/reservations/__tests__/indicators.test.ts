import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("./fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { permitir, TUDO } from "../../reservation-events/__tests__/apoio.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "./app-de-teste.js";
import { AGORA, prepararBanco } from "./fake-db.js";
import { INDICADORES } from "./massa-de-indicadores.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const pedir = (query = "?from=2026-09-01&to=2026-11-30") => request(app).get(`/reservations/indicators${query}`);
const consulta = () => db.reservation.findMany.mock.calls[0][0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  vi.mocked(userHasPermission).mockImplementation(permitir(TUDO) as never);
  prepararBanco(db);
  db.reservation.findMany.mockResolvedValue(INDICADORES);
});

describe("período", () => {
  test("sem datas, vale o mês corrente em São Paulo", async () => {
    const r = await pedir("");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    expect(consulta().where).toEqual({ date: { gte: new Date("2026-10-01T00:00:00Z"), lte: new Date("2026-10-31T00:00:00Z") } });
  });

  test.each(["?from=2026-10-01", "?to=2026-10-01", "?from=2026-10-02&to=2026-10-01", "?from=2024-01-01&to=2026-10-01", "?from=ontem&to=hoje", "?outro=1"])(
    "recusa %s", async (query) => {
      expect((await pedir(query)).status).toBe(400);
      expect(db.reservation.findMany).not.toHaveBeenCalled();
    });
});

describe("reservas", () => {
  test("conta por status, mês, tipo, canal e origem", async () => {
    const { reservations } = (await pedir()).body;
    expect(reservations.total).toBe(9);
    expect(reservations.byStatus).toMatchObject({ CONCLUIDA: 2, CHEGOU: 1, NO_SHOW: 1, CANCELADA: 2, CONFIRMADA: 3, PRE_RESERVA: 0 });
    expect(reservations.byMonth.map((m: { month: string; reservations: number }) => [m.month, m.reservations]))
      .toEqual([["2026-09", 2], ["2026-10", 4], ["2026-11", 3]]);
    expect(reservations.byType[0]).toEqual({ id: "t2", name: "Confraternização", reservations: 5, visits: 1, noShows: 0, cancelled: 1 });
    expect(reservations.byChannel).toContainEqual({ channel: "WHATSAPP", reservations: 1, visits: 1, noShows: 0, cancelled: 0 });
    expect(reservations.byChannel.find((c: { channel: string | null }) => c.channel === null).reservations).toBe(8);
    expect(reservations.bySource).toContainEqual({ id: "s1", name: "Instagram", reservations: 1, visits: 1, noShows: 0, cancelled: 0 });
  });

  test("comparecimento deixa as canceladas fora; ticket só conta visita com consumo", async () => {
    const { attendance, service } = (await pedir()).body;
    expect(attendance).toEqual({ visits: 3, noShows: 1, cancelled: 2, attendanceRate: 0.75, noShowRate: 0.25 });
    expect(service).toEqual({ peopleServed: 18, visitsWithConsumption: 2, totalConsumed: 1000, ticketPerPerson: 66.67 });
  });

  test("período sem nada não inventa taxa", async () => {
    db.reservation.findMany.mockResolvedValue([]);
    const r = (await pedir()).body;
    expect(r.attendance).toEqual({ visits: 0, noShows: 0, cancelled: 0, attendanceRate: null, noShowRate: null });
    expect(r.service.ticketPerPerson).toBeNull();
    expect(r.events.conversion).toEqual({ approvedOrBeyond: 0, lost: 0, open: 0, rate: null });
    expect(r.events.contractedByMonth).toEqual([]);
  });
});

describe("eventos", () => {
  test("conversão deixa os orçamentos em aberto fora e lista os motivos de perda", async () => {
    const { events, canSeeEvents, canSeeValues } = (await pedir()).body;
    expect([canSeeEvents, canSeeValues]).toEqual([true, true]);
    expect(events.byStatus).toMatchObject({ ORCAMENTO_ENVIADO: 1, APROVADO: 1, CONTRATO_ASSINADO: 1, REALIZADO: 1, PERDIDO: 1, ORCAMENTO: 0 });
    expect(events.conversion).toEqual({ approvedOrBeyond: 3, lost: 1, open: 1, rate: 0.75 });
    expect(events.lostByReason).toEqual([{ reason: "PRECO", events: 1 }]);
  });

  test("receita contratada só de contrato assinado ou realizado, pelo mês do evento", async () => {
    const { events } = (await pedir()).body;
    expect(events.contractedByMonth).toEqual([
      { month: "2026-10", events: 1, revenue: 0, withoutValue: 1 },
      { month: "2026-11", events: 1, revenue: 3250, withoutValue: 0 },
    ]);
  });

  test("sem a permissão de valores, preços nem são lidos e a receita não sai", async () => {
    vi.mocked(userHasPermission).mockImplementation(permitir({ reservations: ["view"], "reservation-events": ["view"] }) as never);
    const r = (await pedir()).body;
    expect(r.canSeeValues).toBe(false);
    expect(r.events.contractedByMonth).toEqual([{ month: "2026-10", events: 1 }, { month: "2026-11", events: 1 }]);
    expect(JSON.stringify(consulta().select)).not.toMatch(/pricePerPerson|unitPrice|discountAmount/);
  });

  test("sem a permissão de eventos, a parte de eventos vem nula e sinalizada", async () => {
    vi.mocked(userHasPermission).mockImplementation(permitir({ reservations: ["view"], "reservation-events-values": ["view"] }) as never);
    const r = (await pedir()).body;
    expect(r).toMatchObject({ canSeeEvents: false, canSeeValues: false, events: null });
    expect(consulta().select).not.toHaveProperty("event");
  });

  test("sem sessão", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await pedir()).status).toBe(401);
  });
});
