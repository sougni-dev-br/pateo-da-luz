import { Prisma } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("./fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));

import { prisma } from "../../../config/database.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "./app-de-teste.js";
import { AGORA, prepararBanco, tipo } from "./fake-db.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const erro = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "5" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "ADMIN", mustChangePassword: false } as never);
  prepararBanco(db);
  for (const t of [db.reservationType, db.reservationArea, db.customerSource]) {
    t.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "n1", ...data }));
    t.update.mockImplementation(async ({ data }: { data: object }) => ({ id: "n1", ...data }));
  }
});

describe("opções e configurações", () => {
  test("opções trazem só o que está ativo, com os três turnos", async () => {
    const r = await request(app).get("/reservations/options");
    expect(r.status).toBe(200);
    expect(db.reservationType.findMany.mock.calls[0][0].where).toEqual({ isActive: true });
    expect(db.reservationArea.findMany.mock.calls[0][0].where).toEqual({ isActive: true });
    expect(db.customerSource.findMany.mock.calls[0][0].where).toEqual({ isActive: true });
    expect(r.body.shifts.map((s: { shift: string }) => s.shift)).toEqual(["ALMOCO", "HAPPY_HOUR", "JANTAR"]);
    expect(r.body.shifts[1]).toEqual({ shift: "HAPPY_HOUR", capacity: null, startTime: null, endTime: null });
    expect(r.body.types[0]).not.toHaveProperty("nameKey");
    expect(r.body.channels).toContain("WHATSAPP");
  });

  test("configurações trazem também o que está desativado", async () => {
    const r = await request(app).get("/reservations/settings");
    expect(r.status).toBe(200);
    expect(db.reservationType.findMany.mock.calls[0][0].where).toEqual({});
    expect(r.body.settings).toMatchObject({ occupancyWarningPct: 80, childFreeMaxAge: null });
    expect(r.body.settings).not.toHaveProperty("id");
  });

  const config = {
    childFreeMaxAge: 5, childPaidMaxAge: 10, occupancyWarningPct: 85, guestDeadlineAlertDays: 5, installmentAlertDays: 3,
    shifts: [{ shift: "ALMOCO", capacity: 120, startTime: "11:30", endTime: "15:00" }],
  };

  test("salva configurações e capacidades por turno", async () => {
    const r = await request(app).put("/reservations/settings").send(config);
    expect(r.status).toBe(200);
    expect(db.reservationSettings.upsert.mock.calls[0][0]).toMatchObject({ where: { id: "singleton" }, update: { occupancyWarningPct: 85, childFreeMaxAge: 5 } });
    expect(db.reservationShiftSetting.upsert).toHaveBeenCalledWith({
      where: { shift: "ALMOCO" }, update: { capacity: 120, startTime: "11:30", endTime: "15:00" },
      create: { shift: "ALMOCO", capacity: 120, startTime: "11:30", endTime: "15:00" },
    });
    expect(auditLog).toHaveBeenCalled();
  });

  test.each([
    [{ ...config, childFreeMaxAge: 10 }, /idade/i],
    [{ ...config, occupancyWarningPct: 0 }, /occupancyWarningPct/],
    [{ ...config, shifts: [config.shifts[0], config.shifts[0]] }, /turno/i],
    [{ ...config, shifts: [{ ...config.shifts[0], capacity: 0 }] }, /capacity/],
    [{ ...config, shifts: [{ ...config.shifts[0], startTime: "9h" }] }, /hora/i],
    [{ ...config, shifts: [{ shift: "ALMOCO", capacity: 120 }] }, /startTime/],
    [{ ...config, shifts: [{ shift: "ALMOCO" }] }, /capacity/],
    [{ occupancyWarningPct: 80 }, /childFreeMaxAge/],
  ])("recusa configuração inválida %#", async (corpo, mensagem) => {
    const r = await request(app).put("/reservations/settings").send(corpo);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(mensagem);
    expect(db.reservationSettings.upsert).not.toHaveBeenCalled();
  });
});

describe.each([
  ["types", "reservationType", { name: " Chá   de Bebê ", color: "#aa00cc", isEvent: false, defaultShift: null, isActive: true, sortOrder: 11 }],
  ["areas", "reservationArea", { name: " Chá   de Bebê ", capacity: 40, isActive: true, sortOrder: 1 }],
  ["sources", "customerSource", { name: " Chá   de Bebê ", isActive: true, sortOrder: 9 }],
] as const)("cadastro de %s", (rota, tabela, corpo) => {
  test("cria com nome limpo e chave sem acento", async () => {
    const r = await request(app).post(`/reservations/${rota}`).send(corpo);
    expect(r.status).toBe(201);
    expect(db[tabela].create.mock.calls[0][0].data).toMatchObject({ name: "Chá de Bebê", nameKey: "cha de bebe" });
    expect(r.body).not.toHaveProperty("nameKey");
  });

  test("nome repetido responde 409; inexistente, 404; outro erro, 500", async () => {
    db[tabela].create.mockRejectedValue(erro("P2002"));
    expect((await request(app).post(`/reservations/${rota}`).send(corpo)).status).toBe(409);
    db[tabela].update.mockRejectedValue(erro("P2025"));
    expect((await request(app).put(`/reservations/${rota}/x1`).send(corpo)).status).toBe(404);
    db[tabela].update.mockRejectedValue(new Error("fora do ar"));
    expect((await request(app).put(`/reservations/${rota}/x1`).send(corpo)).status).toBe(500);
  });

  test("edita o registro inteiro e recusa edição parcial", async () => {
    expect((await request(app).put(`/reservations/${rota}/x1`).send(corpo)).status).toBe(200);
    expect((await request(app).put(`/reservations/${rota}/x1`).send({ name: "Outro nome" })).status).toBe(400);
  });

  test("nome sem letras nem números é recusado", async () => {
    expect((await request(app).post(`/reservations/${rota}`).send({ ...corpo, name: "!!!" })).status).toBe(400);
    expect(db[tabela].create).not.toHaveBeenCalled();
  });
});

test("cor do tipo precisa ser #RRGGBB", async () => {
  const r = await request(app).post("/reservations/types").send({ ...tipo, id: undefined, nameKey: undefined, color: "azul" });
  expect(r.status).toBe(400);
});
