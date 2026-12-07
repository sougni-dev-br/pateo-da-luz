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
import { d, festa, permitir, pix, SEM_VALORES, TUDO, VERSAO } from "../../reservation-events/__tests__/apoio.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "./app-de-teste.js";
import { AGORA, HOJE, prepararBanco, reserva } from "./fake-db.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();

// Dados fictícios (repositório público).
const comSinal = {
  depositAmount: d("200.50"), depositDate: new Date("2026-10-09T00:00:00Z"), depositMethodId: "f1",
  depositMethodLabel: "PIX", depositNotes: "Combinado fictício",
};
const sinal = { amount: 200.5, date: "2026-10-09", paymentMethodId: "f1", notes: "Combinado fictício" };
const consumido = { dishId: null, description: "Prato Exemplo", quantity: d(1), unitPrice: d("900.00"), subtotal: d("900.00"), sortOrder: 0 };
const comEvento = { ...festa, ...comSinal, consumptionItems: [consumido], event: { id: "e1", commercialStatus: "ORCAMENTO" } };
const semEvento = { ...reserva, ...comSinal, consumptionItems: [consumido], event: null };
const edicao = {
  updatedAt: VERSAO, typeId: "t2", date: "2026-11-20", shift: "ALMOCO", arrivalTime: "12:30", adults: 20, childrenPaid: 2, childrenFree: 1,
  areaId: null, tables: null, channel: null, occasion: null, onSiteContactName: null, onSiteContactPhone: null, dietaryRestrictions: null,
  needsHighChair: false, needsAccessibility: false, bringsCake: false, needsDecoration: false, notes: "Nova observação", billingMode: null,
  deposit: null, courtesyPeople: 0, courtesyNotes: null,
};
const editada = () => db.reservation.updateMany.mock.calls[0][0].data;
const agenda = () => request(app).get(`/reservations/agenda?from=${HOJE}&to=${HOJE}`);
const permissoes = (p: Parameters<typeof permitir>[0]) => vi.mocked(userHasPermission).mockImplementation(permitir(p) as never);
const nadaDoSinal = (corpo: unknown) => expect(JSON.stringify(corpo)).not.toMatch(/200\.5|699\.5|Combinado fictício|PIX"[^}]*2026-10-09/);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  permissoes(SEM_VALORES);
  prepararBanco(db);
  db.paymentMethod.findMany.mockResolvedValue([pix]);
  db.reservation.findUnique.mockResolvedValue(comEvento);
  db.reservation.findMany.mockResolvedValue([comEvento]);
  db.reservationEvent.findUnique.mockResolvedValue({ id: "e1" });
});

describe("sinal de reserva com evento, sem a permissão de valores", () => {
  test("a ficha não leva o sinal nem o que falta receber, e avisa que está oculto", async () => {
    const r = await request(app).get("/reservations/r1");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ deposit: null, depositHidden: true, consumption: { total: 900, deposit: null, difference: null } });
    nadaDoSinal(r.body);
  });

  test("a agenda não leva o sinal", async () => {
    const r = await agenda();
    expect(r.status).toBe(200);
    expect(r.body.items[0]).toMatchObject({ deposit: null, depositHidden: true });
    nadaDoSinal(r.body);
  });

  test("a resposta de uma gravação também não leva o sinal", async () => {
    const r = await request(app).put("/reservations/r1").send(edicao);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ deposit: null, depositHidden: true });
    nadaDoSinal(r.body);
  });

  test("editar sem ver o sinal mantém o que está gravado", async () => {
    expect((await request(app).put("/reservations/r1").send(edicao)).status).toBe(200);
    expect(editada()).toMatchObject({ notes: "Nova observação" });
    for (const coluna of Object.keys(comSinal)) expect(editada()).not.toHaveProperty(coluna);
  });

  test.each([
    ["outro valor", { ...sinal, amount: 10 }],
    ["o mesmo valor gravado (não serve para adivinhar)", sinal],
  ])("mandar sinal sem poder vê-lo é recusado: %s", async (_n, deposit) => {
    permissoes({ ...SEM_VALORES, "reservation-events-values": ["edit"] });
    const r = await request(app).put("/reservations/r1").send({ ...edicao, deposit });
    expect(r.status).toBe(403);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });
});

describe("reenvio do cadastro depois que a reserva ganhou evento", () => {
  const reenvio = {
    clientRequestId: "pedido-0001", customerId: "c1", typeId: "t2", date: "2026-11-20", shift: "ALMOCO", adults: 20, childrenPaid: 2, childrenFree: 1,
    arrivalTime: "12:30",
  };

  test.each([["com o sinal certo", sinal], ["com outro sinal", { ...sinal, amount: 10 }], ["sem sinal", null]])(
    "a resposta é a mesma %s: não serve para adivinhar",
    async (_n, deposit) => {
      db.reservation.findUnique.mockResolvedValue({ ...comEvento, createdById: "u1", clientRequestId: "pedido-0001" });
      const r = await request(app).post("/reservations").send({ ...reenvio, deposit });
      expect(r.status).toBe(409);
      expect(r.body.message).toMatch(/já salvou/);
      expect(db.reservation.create).not.toHaveBeenCalled();
    },
  );
});

describe("formulário que não viu o sinal", () => {
  test("não apaga o gravado, mesmo que a permissão tenha chegado no meio da edição", async () => {
    permissoes(TUDO);
    expect((await request(app).put("/reservations/r1").send({ ...edicao, keepDeposit: true })).status).toBe(200);
    for (const coluna of Object.keys(comSinal)) expect(editada()).not.toHaveProperty(coluna);
    expect(editada()).not.toHaveProperty("keepDeposit");
  });

  test("pedir para manter e mandar um sinal junto é recusado", async () => {
    permissoes(TUDO);
    expect((await request(app).put("/reservations/r1").send({ ...edicao, deposit: sinal, keepDeposit: true })).status).toBe(400);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });
});

describe("quando o sinal continua à vista", () => {
  test("com a permissão de ver valores", async () => {
    permissoes(TUDO);
    const r = await request(app).get("/reservations/r1");
    expect(r.body).toMatchObject({ deposit: { amount: 200.5 }, depositHidden: false, consumption: { deposit: 200.5, difference: 699.5 } });
    expect((await agenda()).body.items[0]).toMatchObject({ deposit: { amount: 200.5 }, depositHidden: false });
  });

  test("em reserva sem evento, mesmo sem a permissão de valores", async () => {
    db.reservation.findUnique.mockResolvedValue(semEvento);
    db.reservation.findMany.mockResolvedValue([semEvento]);
    const r = await request(app).get("/reservations/r1");
    expect(r.body).toMatchObject({ deposit: { amount: 200.5 }, depositHidden: false, consumption: { difference: 699.5 } });
    expect((await agenda()).body.items[0]).toMatchObject({ deposit: { amount: 200.5 }, depositHidden: false });
  });
});
