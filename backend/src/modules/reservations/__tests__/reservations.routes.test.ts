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
import { AGORA, cliente, HOJE, prepararBanco, reserva, tipo } from "./fake-db.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const duplicado = () => new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5" });
const nova = { customer: { phone: "(11) 90000-0001", name: "Cliente Novo" }, typeId: "t1", date: HOJE, shift: "ALMOCO", adults: 4 };
/** O mesmo preenchimento que gerou a reserva do banco falso. */
const repetida = { ...nova, clientRequestId: "pedido-0001", childrenPaid: 1, childrenFree: 1, arrivalTime: "12:30" };
const comStatus = (status: string, extra: object = {}) => db.reservation.findUnique.mockResolvedValue({ ...reserva, status, ...extra });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  prepararBanco(db);
});

describe("nova reserva", () => {
  test("cria cliente novo, código sequencial, pré-reserva e histórico", async () => {
    const r = await request(app).post("/reservations").send(nova);
    expect(r.status).toBe(201);
    expect(db.customer.create.mock.calls[0][0].data).toMatchObject({ name: "Cliente Novo", phone: "+5511900000001", marketingConsent: false });
    const dados = db.reservation.create.mock.calls[0][0].data;
    expect(dados).toMatchObject({ code: "RES-2026-000007", customerId: "c2", typeId: "t1", status: "PRE_RESERVA", adults: 4, childrenPaid: 0, createdById: "u1" });
    expect(dados.date).toEqual(new Date("2026-10-10T00:00:00Z"));
    expect(dados.statusHistory.create).toEqual({ toStatus: "PRE_RESERVA", userId: "u1" });
    expect(r.body).toMatchObject({ id: "r1", date: HOJE, expectedPeople: 6 });
  });

  test("telefone conhecido reaproveita o cliente e não troca o nome", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    await request(app).post("/reservations").send(nova);
    expect(db.customer.create).not.toHaveBeenCalled();
    expect(db.customer.update).not.toHaveBeenCalled();
    expect(db.reservation.create.mock.calls[0][0].data.customerId).toBe("c1");
  });

  test("cliente novo sem nome é recusado", async () => {
    const r = await request(app).post("/reservations").send({ ...nova, customer: { phone: "11 90000-0001" } });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/nome/i);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test("aceita cliente escolhido pelo id", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    const { customer: _c, ...resto } = nova;
    expect((await request(app).post("/reservations").send({ ...resto, customerId: "c1" })).status).toBe(201);
    expect(db.reservation.create.mock.calls[0][0].data.customerId).toBe("c1");
  });

  test.each([[null, 400], [{ ...cliente, phone: null, anonymizedAt: AGORA }, 409]])("recusa cliente inexistente ou anonimizado", async (achado, status) => {
    db.customer.findUnique.mockResolvedValue(achado);
    const { customer: _c, ...resto } = nova;
    expect((await request(app).post("/reservations").send({ ...resto, customerId: "c1" })).status).toBe(status);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test("toque duplo devolve a mesma reserva sem criar outra", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, clientRequestId: "pedido-0001" });
    const r = await request(app).post("/reservations").send(repetida);
    expect(r.status).toBe(200);
    expect(r.body.id).toBe("r1");
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test.each([
    ["outra data", { date: "2026-10-12" }], ["outro turno", { shift: "JANTAR" }], ["outro número de pessoas", { adults: 9 }],
    ["outro tipo", { typeId: "t2" }], ["outro telefone", { customer: { phone: "11 90000-0055", name: "Outro" } }],
    ["outro horário", { arrivalTime: "13:00" }], ["horário apagado", { arrivalTime: null }], ["observação nova", { notes: "Levar cadeira extra" }],
    ["outro ambiente", { areaId: "a1" }], ["outro canal", { channel: "WHATSAPP" }], ["cadeira infantil", { needsHighChair: true }],
  ])("mesmo identificador com %s não é tratado como repetição", async (_nome, mudou) => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, clientRequestId: "pedido-0001" });
    const r = await request(app).post("/reservations").send({ ...repetida, ...mudou });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain("RES-2026-000001");
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test("identificador de outro usuário não devolve a reserva dele", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, clientRequestId: "pedido-0001", createdById: "u2" });
    const r = await request(app).post("/reservations").send({ ...nova, clientRequestId: "pedido-0001", childrenPaid: 1, childrenFree: 1 });
    expect(r.status).toBe(409);
    expect(r.body).not.toHaveProperty("customer");
  });

  test("corrida no mesmo telefone tenta de novo e usa o cliente que venceu", async () => {
    db.customer.findUnique.mockResolvedValueOnce(null).mockResolvedValue(cliente);
    db.customer.create.mockRejectedValueOnce(duplicado());
    const r = await request(app).post("/reservations").send(nova);
    expect(r.status).toBe(201);
    expect(db.reservation.create.mock.calls[0][0].data.customerId).toBe("c1");
  });

  test("conflito que não se resolve vira 409, não erro 500", async () => {
    db.reservation.create.mockRejectedValue(duplicado());
    expect((await request(app).post("/reservations").send(nova)).status).toBe(409);
  });

  test.each([
    ["tipo inexistente", () => db.reservationType.findUnique.mockResolvedValue(null), {}],
    ["tipo desativado", () => db.reservationType.findUnique.mockResolvedValue({ ...tipo, isActive: false }), {}],
    ["ambiente desativado", () => db.reservationArea.findUnique.mockResolvedValue({ id: "a1", isActive: false }), { areaId: "a1" }],
  ])("recusa %s", async (_nome, preparar, extra) => {
    preparar();
    expect((await request(app).post("/reservations").send({ ...nova, ...extra })).status).toBe(400);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test.each([
    [{ ...nova, customer: undefined }, /cliente/i],
    [{ ...nova, customerId: "c1" }, /cliente/i],
    [{ ...nova, adults: 0 }, /pessoa/i],
    [{ ...nova, adults: -1 }, /adults/],
    [{ ...nova, date: "2026-02-30" }, /data/i],
    [{ ...nova, date: "10/10/2026" }, /data/i],
    [{ ...nova, date: "2099-01-01" }, /data/i],
    [{ ...nova, shift: "MANHA" }, /shift/],
    [{ ...nova, arrivalTime: "25:00" }, /hora/i],
    [{ ...nova, status: "CHEGOU" }, /status/],
    [{ ...nova, notes: "a\u0000b" }, /caractere/],
    [{ ...nova, onSiteContactPhone: "123" }, /DDD/],
  ])("valida a entrada %#", async (corpo, mensagem) => {
    const r = await request(app).post("/reservations").send(corpo as object);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(mensagem);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test("a auditoria não recebe nome, telefone nem textos livres", async () => {
    await request(app).post("/reservations").send({ ...nova, notes: "alergia a camarão", occasion: "surpresa", onSiteContactName: "Contato" });
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls)).not.toMatch(/90000|Cliente|camar|surpresa|Contato/i);
  });
});

describe("autopreenchimento pelo telefone", () => {
  test("devolve só o mínimo", async () => {
    db.customer.findUnique.mockResolvedValue({ id: "c1", name: "Cliente Exemplo", isWhatsapp: true });
    const r = await request(app).post("/reservations/customer-lookup").send({ phone: "11 90000-0001" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ phone: "+5511900000001", customer: { id: "c1", name: "Cliente Exemplo", isWhatsapp: true } });
    expect(db.customer.findUnique.mock.calls[0][0]).toEqual({ where: { phone: "+5511900000001" }, select: { id: true, name: true, isWhatsapp: true } });
  });

  test("telefone desconhecido devolve vazio; inválido é recusado", async () => {
    expect((await request(app).post("/reservations/customer-lookup").send({ phone: "11 90000-0099" })).body.customer).toBeNull();
    expect((await request(app).post("/reservations/customer-lookup").send({ phone: "12" })).status).toBe(400);
  });
});

describe("ficha e edição", () => {
  const edicao = {
    updatedAt: AGORA.toISOString(), typeId: "t1", date: HOJE, shift: "ALMOCO", arrivalTime: "13:00", adults: 6, childrenPaid: 0, childrenFree: 0, areaId: null,
    tables: "12", channel: "WHATSAPP", occasion: null, onSiteContactName: null, onSiteContactPhone: null, dietaryRestrictions: null,
    needsHighChair: true, needsAccessibility: false, bringsCake: false, needsDecoration: false, notes: null, billingMode: null, deposit: null, courtesyPeople: 0, courtesyNotes: null,
  };

  test("a ficha traz histórico com nome de quem fez, próximos passos e o que dá para desfazer", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, statusHistory: [{ fromStatus: null, toStatus: "PRE_RESERVA", reason: null, userId: "u1", createdAt: AGORA }] });
    const r = await request(app).get("/reservations/r1");
    expect(r.body).toMatchObject({ createdByName: "Operador", confirmedByName: "Operador", nextStatuses: ["CHEGOU", "CANCELADA", "NO_SHOW"], undoTo: null });
    expect(r.body.history[0]).toMatchObject({ toStatus: "PRE_RESERVA", userName: "Operador" });
    expect(r.body.customer).toEqual({ id: "c1", name: "Cliente Exemplo", phone: "+5511900000001", isWhatsapp: true, anonymized: false });
    expect(r.body).not.toHaveProperty("createdById");
    expect(r.body).not.toHaveProperty("clientRequestId");
  });

  test("reserva inexistente ou id torto responde 404", async () => {
    db.reservation.findUnique.mockResolvedValue(null);
    expect((await request(app).get("/reservations/r9")).status).toBe(404);
    expect((await request(app).get("/reservations/a%00b")).status).toBe(404);
  });

  test("edição grava a ficha e registra na auditoria só nomes de campos", async () => {
    const r = await request(app).put("/reservations/r1").send(edicao);
    expect(r.status).toBe(200);
    expect(db.reservation.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "r1", status: "CONFIRMADA", updatedAt: AGORA, customer: { anonymizedAt: null } }, data: { adults: 6, tables: "12" } });
    expect(db.reservation.updateMany.mock.calls[0][0].data).not.toHaveProperty("updatedAt");
    const novo = (vi.mocked(auditLog).mock.calls[0][0] as { newValue: { campos: string[] } }).newValue;
    expect(novo.campos).toEqual(expect.arrayContaining(["adults", "tables", "arrivalTime"]));
    expect(novo.campos).not.toContain("date");
  });

  test("edição parcial é recusada", async () => {
    const { notes: _n, ...parcial } = edicao;
    const r = await request(app).put("/reservations/r1").send(parcial);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/notes/);
  });

  test("não troca o cliente nem o status pela edição", async () => {
    expect((await request(app).put("/reservations/r1").send({ ...edicao, customerId: "c2" })).status).toBe(400);
    expect((await request(app).put("/reservations/r1").send({ ...edicao, status: "CHEGOU" })).status).toBe(400);
  });

  test.each(["CHEGOU", "CONCLUIDA", "CANCELADA", "NO_SHOW"])("em %s a data e o turno não mudam", async (status) => {
    comStatus(status);
    expect((await request(app).put("/reservations/r1").send({ ...edicao, date: "2026-10-12" })).status).toBe(409);
    expect((await request(app).put("/reservations/r1").send({ ...edicao, shift: "JANTAR" })).status).toBe(409);
    expect((await request(app).put("/reservations/r1").send(edicao)).status).toBe(200);
  });

  test("mantém tipo e ambiente desativados que a reserva já usava", async () => {
    db.reservationType.findUnique.mockResolvedValue({ ...tipo, isActive: false });
    expect((await request(app).put("/reservations/r1").send(edicao)).status).toBe(200);
  });

  test("tela desatualizada não apaga a edição de outra pessoa", async () => {
    const r = await request(app).put("/reservations/r1").send({ ...edicao, updatedAt: "2026-10-10T14:00:00.000Z" });
    expect(r.status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("reserva de cliente anonimizado não volta a receber dados pessoais", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, customer: { ...cliente, phone: null, anonymizedAt: AGORA } });
    expect((await request(app).put("/reservations/r1").send({ ...edicao, notes: "texto" })).status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("alteração simultânea responde 409", async () => {
    db.reservation.updateMany.mockResolvedValue({ count: 0 });
    expect((await request(app).put("/reservations/r1").send(edicao)).status).toBe(409);
    expect(auditLog).not.toHaveBeenCalled();
  });
});

describe("status", () => {
  test("confirmar grava quem e quando, com histórico", async () => {
    comStatus("PRE_RESERVA", { confirmedById: null, confirmedAt: null });
    const r = await request(app).post("/reservations/r1/status").send({ status: "CONFIRMADA" });
    expect(r.status).toBe(200);
    expect(db.reservation.updateMany).toHaveBeenCalledWith({ where: { id: "r1", status: "PRE_RESERVA", updatedAt: AGORA, customer: { anonymizedAt: null } }, data: { status: "CONFIRMADA", confirmedById: "u1", confirmedAt: AGORA } });
    expect(db.reservationStatusHistory.create).toHaveBeenCalledWith({ data: { reservationId: "r1", fromStatus: "PRE_RESERVA", toStatus: "CONFIRMADA", reason: null, userId: "u1" } });
  });

  test("cancelar exige motivo e o motivo não vai para a auditoria", async () => {
    expect((await request(app).post("/reservations/r1/status").send({ status: "CANCELADA" })).status).toBe(400);
    expect((await request(app).post("/reservations/r1/status").send({ status: "CANCELADA", reason: "  " })).status).toBe(400);
    const r = await request(app).post("/reservations/r1/status").send({ status: "CANCELADA", reason: "motivo particular" });
    expect(r.status).toBe(200);
    expect(db.reservation.updateMany.mock.calls[0][0].data).toEqual({ status: "CANCELADA", cancelReason: "motivo particular" });
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls)).not.toContain("particular");
  });

  test("transição fora da tabela responde 409 sem gravar", async () => {
    comStatus("CONCLUIDA");
    expect((await request(app).post("/reservations/r1/status").send({ status: "CANCELADA", reason: "x y" })).status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("chegada não entra pela rota de status: precisa do check-in", async () => {
    expect((await request(app).post("/reservations/r1/status").send({ status: "CHEGOU" })).status).toBe(400);
  });

  test("se outra pessoa mudou antes, responde 409 e não grava histórico", async () => {
    db.reservation.updateMany.mockResolvedValue({ count: 0 });
    expect((await request(app).post("/reservations/r1/status").send({ status: "NO_SHOW" })).status).toBe(409);
    expect(db.reservationStatusHistory.create).not.toHaveBeenCalled();
  });
});

describe("check-in", () => {
  test("um toque usa a hora de agora e o número previsto", async () => {
    const r = await request(app).post("/reservations/r1/check-in").send({});
    expect(r.status).toBe(200);
    expect(db.reservation.updateMany).toHaveBeenCalledWith({ where: { id: "r1", status: "CONFIRMADA", updatedAt: AGORA, customer: { anonymizedAt: null } }, data: { status: "CHEGOU", arrivedAt: AGORA, actualPeople: 6 } });
    expect(db.reservationStatusHistory.create.mock.calls[0][0].data).toMatchObject({ toStatus: "CHEGOU", fromStatus: "CONFIRMADA" });
  });

  test("aceita número real e hora informados", async () => {
    await request(app).post("/reservations/r1/check-in").send({ actualPeople: 9, arrivedAt: "2026-10-10T14:20:00.000Z" });
    expect(db.reservation.updateMany.mock.calls[0][0].data).toMatchObject({ actualPeople: 9, arrivedAt: new Date("2026-10-10T14:20:00.000Z") });
  });

  test.each([
    [{ actualPeople: 0 }], [{ arrivedAt: "2026-10-10T18:00:00.000Z" }], [{ arrivedAt: "2026-10-09T15:00:00.000Z" }], [{ arrivedAt: "ontem" }], [{ arrivedAt: "2026-10-10T10:00:00+99:99" }], [{ arrivedAt: "2026-10-10T10:00:00+24:00" }],
  ])("recusa %j", async (corpo) => {
    expect((await request(app).post("/reservations/r1/check-in").send(corpo)).status).toBe(400);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("não faz check-in de reserva futura nem duas vezes", async () => {
    comStatus("CONFIRMADA", { date: new Date("2026-10-11T00:00:00Z") });
    expect((await request(app).post("/reservations/r1/check-in").send({})).status).toBe(409);
    comStatus("CHEGOU");
    expect((await request(app).post("/reservations/r1/check-in").send({})).status).toBe(409);
  });
});

describe("desfazer", () => {
  test.each([
    ["CONCLUIDA", { status: "CHEGOU" }],
    ["CHEGOU", { status: "CONFIRMADA", arrivedAt: null, actualPeople: null }],
    ["NO_SHOW", { status: "CONFIRMADA" }],
    ["CANCELADA", { status: "PRE_RESERVA", cancelReason: null, confirmedById: null, confirmedAt: null }],
  ])("%s volta um passo", async (de, data) => {
    comStatus(de);
    const r = await request(app).post("/reservations/r1/undo-status").send({ from: de, reason: "lançado por engano" });
    expect(r.status).toBe(200);
    expect(db.reservation.updateMany).toHaveBeenCalledWith({ where: { id: "r1", status: de, updatedAt: AGORA, customer: { anonymizedAt: null } }, data });
    expect(db.reservationStatusHistory.create.mock.calls[0][0].data).toMatchObject({ fromStatus: de, reason: "lançado por engano" });
  });

  test("chegada direta da pré-reserva, ao ser desfeita, registra quem confirmou", async () => {
    comStatus("CHEGOU", { confirmedById: null, confirmedAt: null });
    await request(app).post("/reservations/r1/undo-status").send({ from: "CHEGOU", reason: "engano" });
    expect(db.reservation.updateMany.mock.calls[0][0].data).toMatchObject({ status: "CONFIRMADA", confirmedById: "u1", confirmedAt: AGORA });
  });

  test("no-show direto da pré-reserva, ao ser desfeito, registra quem confirmou", async () => {
    comStatus("NO_SHOW", { confirmedById: null, confirmedAt: null });
    await request(app).post("/reservations/r1/undo-status").send({ from: "NO_SHOW", reason: "engano" });
    expect(db.reservation.updateMany.mock.calls[0][0].data).toEqual({ status: "CONFIRMADA", confirmedById: "u1", confirmedAt: AGORA });
  });

  test("exige motivo e o status que a tela estava vendo", async () => {
    comStatus("CHEGOU");
    expect((await request(app).post("/reservations/r1/undo-status").send({ from: "CHEGOU" })).status).toBe(400);
    expect((await request(app).post("/reservations/r1/undo-status").send({ from: "CONCLUIDA", reason: "engano" })).status).toBe(409);
    comStatus("PRE_RESERVA");
    expect((await request(app).post("/reservations/r1/undo-status").send({ from: "PRE_RESERVA", reason: "engano" })).status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });
});

describe("agenda", () => {
  test("lista o período com filtros; a lotação ignora os filtros", async () => {
    db.reservation.findMany.mockResolvedValueOnce([reserva]).mockResolvedValueOnce([
      { date: reserva.date, shift: "ALMOCO", status: "CONFIRMADA", adults: 90, childrenPaid: 0, childrenFree: 0, actualPeople: null },
    ]);
    const r = await request(app).get(`/reservations/agenda?from=${HOJE}&to=2026-10-16&shift=ALMOCO&status=CONFIRMADA&typeId=t1`);
    expect(r.status).toBe(200);
    expect(db.reservation.findMany.mock.calls[0][0].where).toMatchObject({ shift: "ALMOCO", status: "CONFIRMADA", typeId: "t1" });
    expect(db.reservation.findMany.mock.calls[1][0].where).toEqual({ date: { gte: new Date("2026-10-10T00:00:00Z"), lte: new Date("2026-10-16T00:00:00Z") } });
    expect(r.body.items[0]).toMatchObject({ code: "RES-2026-000001", date: HOJE, expectedPeople: 6, customer: { name: "Cliente Exemplo" } });
    expect(r.body.occupancy[0]).toMatchObject({ people: 90, capacity: 100, level: "WARNING" });
  });

  test.each(["", "?from=2026-10-10", "?from=2026-10-10&to=2026-10-09", "?from=2026-10-01&to=2026-12-01", `?from=${HOJE}&to=${HOJE}&shift=X`, `?from=${HOJE}&from=${HOJE}&to=${HOJE}`])(
    "recusa o período %j", async (query) => {
      expect((await request(app).get(`/reservations/agenda${query}`)).status).toBe(400);
      expect(db.reservation.findMany).not.toHaveBeenCalled();
    });
});
