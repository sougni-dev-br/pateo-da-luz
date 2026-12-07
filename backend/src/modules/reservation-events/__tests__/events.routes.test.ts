import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("../../reservations/__tests__/fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "../../reservations/__tests__/app-de-teste.js";
import { AGORA, prepararBanco } from "../../reservations/__tests__/fake-db.js";
import { d, doCardapio, evento, eventoCompleto, extra, festa, parcela, permitir, prato, SEM_VALORES, TUDO, VERSAO } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const permissoes = (p: typeof TUDO) => vi.mocked(userHasPermission).mockImplementation(permitir(p) as never);
const auditado = () => JSON.stringify(vi.mocked(auditLog).mock.calls.map((c) => c[0]));

const dados = {
  updatedAt: VERSAO, packageName: " Pacote Exemplo ", menuDescription: "Cardápio fictício", minGuests: 30, guestConfirmDeadline: "2026-11-10",
  finalGuests: null, responsibleUserId: "u1", documentUrl: "https://exemplo.test/orcamento", pricePerPerson: 100, discountAmount: 50,
};
const semPrecos = (() => { const { pricePerPerson: _p, discountAmount: _d, ...resto } = dados; return resto; })();
const salvar = (corpo: object = dados) => request(app).put("/reservation-events/r1").send(corpo);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  prepararBanco(db);
  permissoes(TUDO);
  db.reservation.findUnique.mockResolvedValue(festa);
  db.reservationEvent.findUnique.mockResolvedValue(eventoCompleto);
  db.user.findUnique.mockResolvedValue({ id: "u1", isActive: true });
  db.dish.findMany.mockResolvedValue([prato]);
});

describe("ficha do evento", () => {
  test("com permissão de valores traz preços e totais", async () => {
    const r = await request(app).get("/reservation-events/r1");
    expect(r.status).toBe(200);
    expect(r.body.canSeeValues).toBe(true);
    expect(r.body.reservation).toMatchObject({ id: "r1", code: "RES-2026-000001", date: "2026-11-20", expectedPeople: 23, isEventType: true });
    expect(r.body.event).toMatchObject({ commercialStatus: "ORCAMENTO", pricePerPerson: 100, discountAmount: 50, responsibleName: "Operador", guestConfirmDeadline: "2026-10-15" });
    expect(r.body.event.totals.total).toBe(3250);
    expect(r.body.event.items[1]).toMatchObject({ kind: "EXTRA", unitPrice: 150, subtotal: 300 });
    expect(r.body.event.schedule).toEqual([{ time: "19:00", label: "Chegada" }]);
  });

  test("sem permissão de valores não sai preço, total nem subtotal", async () => {
    permissoes(SEM_VALORES);
    const r = await request(app).get("/reservation-events/r1");
    expect(r.body.canSeeValues).toBe(false);
    for (const chave of ["pricePerPerson", "discountAmount", "totals"]) expect(r.body.event).not.toHaveProperty(chave);
    for (const item of r.body.event.items) {
      expect(item).not.toHaveProperty("unitPrice");
      expect(item).not.toHaveProperty("subtotal");
    }
    expect(JSON.stringify(r.body)).not.toMatch(/150|3250/);
  });

  test("reserva comum e sem orçamento não abre por aqui (nem entrega o telefone)", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(null);
    db.reservation.findUnique.mockResolvedValue({ ...festa, type: { ...festa.type, isEvent: false } });
    const r = await request(app).get("/reservation-events/r1");
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/90000/);
  });

  test("reserva sem orçamento devolve evento vazio; reserva inexistente, 404", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(null);
    expect((await request(app).get("/reservation-events/r1")).body.event).toBeNull();
    db.reservation.findUnique.mockResolvedValue(null);
    expect((await request(app).get("/reservation-events/r1")).status).toBe(404);
  });
});

describe("lista e alertas", () => {
  const naLista = { ...eventoCompleto, installments: [{ ...parcela, status: "PAGO" }], reservation: festa };

  test("lista o funil, com as reservas de evento ainda sem orçamento", async () => {
    db.reservationEvent.findMany.mockResolvedValue([naLista]);
    db.reservation.findMany.mockResolvedValue([{ ...festa, id: "r2" }]);
    const r = await request(app).get("/reservation-events");
    expect(r.body.items[0]).toMatchObject({ reservationId: "r1", commercialStatus: "ORCAMENTO", customerName: "Cliente Exemplo", total: 3250, paid: 1000 });
    expect(r.body.withoutProposal[0]).toMatchObject({ reservationId: "r2", date: "2026-11-20" });
    expect(r.body.truncated).toBe(false);
    expect(db.reservationEvent.findMany.mock.calls[0][0].take).toBeGreaterThan(0);
  });

  test("sem valores a lista não traz total nem pago", async () => {
    permissoes(SEM_VALORES);
    db.reservationEvent.findMany.mockResolvedValue([naLista]);
    const r = await request(app).get("/reservation-events");
    expect(r.body.items[0]).not.toHaveProperty("total");
    expect(r.body.items[0]).not.toHaveProperty("paid");
    expect(r.body.canSeeValues).toBe(false);
  });

  test("byte nulo no filtro de responsável é recusado, não vira erro 500", async () => {
    expect((await request(app).get("/reservation-events?responsibleUserId=%00")).status).toBe(400);
  });

  test("filtro inválido é recusado", async () => {
    expect((await request(app).get("/reservation-events?status=XPTO")).status).toBe(400);
    expect((await request(app).get("/reservation-events?from=2026-12-01&to=2026-11-01")).status).toBe(400);
  });

  test("alertas de prazo de convidados e de parcelas", async () => {
    db.reservationEvent.findMany.mockResolvedValue([{ ...evento, reservation: festa }]);
    db.reservationEventInstallment.findMany.mockResolvedValue([{ ...parcela, event: { reservation: festa } }]);
    const r = await request(app).get("/reservation-events/alerts");
    expect(r.body.guestDeadlines[0]).toMatchObject({ reservationId: "r1", deadline: "2026-10-15", overdue: false });
    expect(r.body.installments[0]).toMatchObject({ reservationId: "r1", amount: 1000, dueDate: "2026-10-05", overdue: true });
  });

  test("sem valores, o alerta de parcelas vem nulo (e não vazio)", async () => {
    permissoes(SEM_VALORES);
    const r = await request(app).get("/reservation-events/alerts");
    expect(r.body.installments).toBeNull();
    expect(db.reservationEventInstallment.findMany).not.toHaveBeenCalled();
  });

  test("responsáveis possíveis são os usuários ativos, só com id e nome", async () => {
    const r = await request(app).get("/reservation-events/users");
    expect(r.body.items).toEqual([{ id: "u1", name: "Operador" }]);
    expect(db.user.findMany.mock.calls[0][0]).toMatchObject({ where: { isActive: true }, select: { id: true, name: true } });
  });
});

describe("dados do orçamento", () => {
  test("cria o evento da reserva, com histórico, e trava a reserva", async () => {
    db.reservationEvent.findUnique.mockResolvedValueOnce(null);
    const r = await salvar({ ...dados, updatedAt: null });
    expect(r.status).toBe(200);
    const criado = db.reservationEvent.create.mock.calls[0][0].data;
    expect(criado).toMatchObject({ reservationId: "r1", packageName: "Pacote Exemplo", pricePerPerson: 100, discountAmount: 50 });
    expect(criado.statusHistory.create).toMatchObject({ toStatus: "ORCAMENTO", userId: "u1" });
    expect(db.reservation.updateMany.mock.calls[0][0].where).toMatchObject({ id: "r1", status: "CONFIRMADA", updatedAt: AGORA });
  });

  test("edita com a versão lida", async () => {
    expect((await salvar()).status).toBe(200);
    expect(db.reservationEvent.updateMany.mock.calls[0][0].where).toMatchObject({ id: "e1", updatedAt: AGORA });
  });

  test.each([
    ["versão antiga", { ...dados, updatedAt: "2026-10-01T00:00:00.000Z" }],
    ["criação repetida", { ...dados, updatedAt: null }],
  ])("%s responde 409", async (_n, corpo) => {
    expect((await salvar(corpo)).status).toBe(409);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
    expect(db.reservationEvent.create).not.toHaveBeenCalled();
  });

  test("o que mudou no caminho também responde 409", async () => {
    db.reservationEvent.updateMany.mockResolvedValue({ count: 0 });
    expect((await salvar()).status).toBe(409);
  });

  test("só reserva de tipo evento ganha orçamento", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(null);
    db.reservation.findUnique.mockResolvedValue({ ...festa, type: { ...festa.type, isEvent: false } });
    expect((await salvar({ ...dados, updatedAt: null })).status).toBe(409);
  });

  test.each(["CANCELADA", "NO_SHOW"])("reserva %s não ganha orçamento", async (status) => {
    db.reservationEvent.findUnique.mockResolvedValue(null);
    db.reservation.findUnique.mockResolvedValue({ ...festa, status });
    expect((await salvar({ ...dados, updatedAt: null })).status).toBe(409);
  });

  test("evento perdido e cliente anonimizado não são alterados", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, commercialStatus: "PERDIDO" });
    expect((await salvar()).status).toBe(409);
    db.reservationEvent.findUnique.mockResolvedValue(eventoCompleto);
    db.reservation.findUnique.mockResolvedValue({ ...festa, customer: { ...festa.customer, anonymizedAt: AGORA } });
    expect((await salvar()).status).toBe(409);
  });

  test("sem valores: edita o resto e preserva o preço gravado", async () => {
    permissoes(SEM_VALORES);
    expect((await salvar(semPrecos)).status).toBe(200);
    const gravado = db.reservationEvent.updateMany.mock.calls[0][0].data;
    expect(gravado).not.toHaveProperty("pricePerPerson");
    expect(gravado).not.toHaveProperty("discountAmount");
  });

  test.each([{ pricePerPerson: 1 }, { discountAmount: 1 }, { pricePerPerson: null }])("sem valores: mandar %o é 403", async (campo) => {
    permissoes(SEM_VALORES);
    const r = await salvar({ ...semPrecos, ...campo });
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/valores/i);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });

  describe("convidados mexem no total: só com a permissão de valores", () => {
    test.each([{ minGuests: 40 }, { minGuests: null }, { finalGuests: 25 }])("sem valores: mudar %o é 403", async (campo) => {
      permissoes(SEM_VALORES);
      const r = await salvar({ ...semPrecos, ...campo });
      expect(r.status).toBe(403);
      expect(r.body.message).toMatch(/convidados/i);
      expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
    });

    test("sem valores: reenviar os convidados gravados passa", async () => {
      permissoes(SEM_VALORES);
      expect((await salvar({ ...semPrecos, minGuests: 30, finalGuests: null })).status).toBe(200);
    });

    test("sem valores: criar com convidados é 403; sem convidados, cria", async () => {
      permissoes(SEM_VALORES);
      db.reservationEvent.findUnique.mockResolvedValue(null);
      expect((await salvar({ ...semPrecos, updatedAt: null })).status).toBe(403);
      expect(db.reservationEvent.create).not.toHaveBeenCalled();
      expect((await salvar({ ...semPrecos, updatedAt: null, minGuests: null, finalGuests: null })).status).toBe(200);
    });

    test("com valores: muda os convidados", async () => {
      expect((await salvar({ ...dados, minGuests: 40, finalGuests: 25 })).status).toBe(200);
      expect(db.reservationEvent.updateMany.mock.calls[0][0].data).toMatchObject({ minGuests: 40, finalGuests: 25 });
    });
  });

  test.each([
    ["link que não é http", { documentUrl: "javascript:alert(1)" }],
    ["link sem esquema", { documentUrl: "exemplo.test/x" }],
    ["preço negativo", { pricePerPerson: -1 }],
    ["três casas", { discountAmount: 1.005 }],
    ["mínimo quebrado", { minGuests: 1.5 }],
    ["data inválida", { guestConfirmDeadline: "2026-02-30" }],
    ["campo desconhecido", { commercialStatus: "REALIZADO" }],
  ])("recusa %s", async (_n, campo) => {
    expect((await salvar({ ...dados, ...campo })).status).toBe(400);
  });

  test("campo omitido é recusado: a edição substitui o registro", async () => {
    const { menuDescription: _m, ...incompleto } = dados;
    expect((await salvar(incompleto)).status).toBe(400);
  });

  test("responsável precisa ser um usuário ativo", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, responsibleUserId: null });
    db.user.findUnique.mockResolvedValue({ id: "u9", isActive: false });
    expect((await salvar({ ...dados, responsibleUserId: "u9" })).status).toBe(400);
  });

  test("a auditoria não leva texto livre nem link", async () => {
    await salvar();
    expect(auditLog).toHaveBeenCalled();
    expect(auditado()).not.toMatch(/Pacote Exemplo|fictício|exemplo\.test/);
  });
});

describe("itens", () => {
  const itens = [{ kind: "CARDAPIO", dishId: "p1", quantity: 1 }, { kind: "EXTRA", description: "Decoração fictícia", quantity: 2, unitPrice: 150 }];
  const put = (items: object[], updatedAt = VERSAO) => request(app).put("/reservation-events/r1/items").send({ updatedAt, items });

  test("substitui a lista, usando o nome do prato", async () => {
    expect((await put(itens)).status).toBe(200);
    expect(db.reservationEventItem.deleteMany).toHaveBeenCalledWith({ where: { eventId: "e1" } });
    expect(db.reservationEventItem.createMany.mock.calls[0][0].data).toMatchObject([
      { kind: "CARDAPIO", description: "Prato Exemplo", unitPrice: null, sortOrder: 0 },
      { kind: "EXTRA", unitPrice: 150, sortOrder: 1 },
    ]);
  });

  test("sem valores: troca só o cardápio e os extras ficam como estavam", async () => {
    permissoes(SEM_VALORES);
    expect((await put([itens[0]])).status).toBe(200);
    expect(db.reservationEventItem.deleteMany).toHaveBeenCalledWith({ where: { eventId: "e1", kind: "CARDAPIO" } });
  });

  test("sem valores: os extras preservados vão para depois do novo cardápio", async () => {
    permissoes(SEM_VALORES);
    await put([itens[0], itens[0]]);
    expect(db.reservationEventItem.update).toHaveBeenCalledWith({ where: { id: "i2" }, data: { sortOrder: 2 } });
  });

  test("sem valores: mandar extra é 403", async () => {
    permissoes(SEM_VALORES);
    expect((await put(itens)).status).toBe(403);
    expect(db.reservationEventItem.deleteMany).not.toHaveBeenCalled();
  });

  test.each([
    ["extra sem preço", { kind: "EXTRA", description: "x", quantity: 1 }],
    ["cardápio com preço", { kind: "CARDAPIO", description: "x", quantity: 1, unitPrice: 10 }],
    ["sem prato nem descrição", { kind: "CARDAPIO", quantity: 1 }],
    ["quantidade zero", { kind: "CARDAPIO", description: "x", quantity: 0 }],
  ])("recusa %s", async (_n, item) => {
    expect((await put([item])).status).toBe(400);
  });

  test("prato fora do salão não entra, a não ser que já estivesse", async () => {
    db.dish.findMany.mockResolvedValue([{ ...prato, id: "p9", fichaDeBuffet: true }]);
    expect((await put([{ kind: "CARDAPIO", dishId: "p9", quantity: 1 }])).status).toBe(400);
    db.dish.findMany.mockResolvedValue([{ ...prato, isActive: false }]);
    expect((await put([{ kind: "CARDAPIO", dishId: "p1", quantity: 1 }])).status).toBe(200);
  });

  test("tela antiga, evento ausente e reserva anonimizada são recusados", async () => {
    expect((await put(itens, "2026-10-01T00:00:00.000Z")).status).toBe(409);
    db.reservationEvent.findUnique.mockResolvedValue(null);
    expect((await put(itens)).status).toBe(404);
  });

  test("a auditoria guarda contagens e a soma dos extras de antes e depois", async () => {
    await put([]);
    expect(vi.mocked(auditLog).mock.calls[0][0]).toMatchObject({ previousValue: { itens: 2, extras: "300.00" }, newValue: { itens: 0, extras: "0.00" } });
    expect(auditado()).not.toMatch(/fictícia/);
  });
});

describe("programação do dia", () => {
  const put = (items: object[]) => request(app).put("/reservation-events/r1/schedule").send({ updatedAt: VERSAO, items });

  test("grava em ordem de horário", async () => {
    expect((await put([{ time: "21:00", label: "Bolo" }, { time: "19:00", label: " Chegada " }])).status).toBe(200);
    expect(db.reservationEventScheduleItem.createMany.mock.calls[0][0].data).toMatchObject([
      { time: "19:00", label: "Chegada", sortOrder: 0 }, { time: "21:00", label: "Bolo", sortOrder: 1 },
    ]);
    expect(auditado()).not.toMatch(/Bolo/);
  });

  test("lista vazia apaga", async () => {
    expect((await put([])).status).toBe(200);
    expect(db.reservationEventScheduleItem.createMany).not.toHaveBeenCalled();
  });

  test.each([{ time: "25:00", label: "x" }, { time: "19:00", label: "  " }])("recusa %o", async (item) => {
    expect((await put([item])).status).toBe(400);
  });
});

describe("etapa comercial", () => {
  const mudar = (corpo: object) => request(app).post("/reservation-events/r1/status").send({ updatedAt: VERSAO, ...corpo });

  test("avança com histórico e muda a versão da reserva", async () => {
    expect((await mudar({ status: "APROVADO" })).status).toBe(200);
    expect(db.reservationEvent.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "e1", commercialStatus: "ORCAMENTO", updatedAt: AGORA }, data: { commercialStatus: "APROVADO" } });
    expect(db.reservationEventStatusHistory.create.mock.calls[0][0].data).toMatchObject({ eventId: "e1", fromStatus: "ORCAMENTO", toStatus: "APROVADO" });
    expect(db.reservation.updateMany.mock.calls[0][0].where).toMatchObject({ id: "r1", updatedAt: AGORA });
    expect(db.reservationStatusHistory.create).not.toHaveBeenCalled();
  });

  test("perdido pede o motivo", async () => {
    expect((await mudar({ status: "PERDIDO" })).status).toBe(400);
    expect((await mudar({ status: "APROVADO", lostReason: "PRECO" })).status).toBe(400);
  });

  test("perdido cancela a reserva na mesma transação", async () => {
    expect((await mudar({ status: "PERDIDO", lostReason: "PRECO", notes: "Motivo fictício" })).status).toBe(200);
    expect(db.reservationEvent.updateMany.mock.calls[0][0].data).toMatchObject({ commercialStatus: "PERDIDO", lostReason: "PRECO", lostNotes: "Motivo fictício" });
    expect(db.reservation.updateMany.mock.calls[0][0].data).toMatchObject({ status: "CANCELADA", cancelReason: "Motivo fictício" });
    expect(db.reservationStatusHistory.create.mock.calls[0][0].data).toMatchObject({ fromStatus: "CONFIRMADA", toStatus: "CANCELADA" });
    expect(auditado()).not.toMatch(/fictício/);
  });

  test("o motivo e a observação ficam no histórico do evento", async () => {
    await mudar({ status: "PERDIDO", lostReason: "PRECO", notes: "Motivo fictício" });
    expect(db.reservationEventStatusHistory.create.mock.calls[0][0].data.reason).toBe("Preço: Motivo fictício");
  });

  test("perdido sem observação cancela com o rótulo do motivo", async () => {
    await mudar({ status: "PERDIDO", lostReason: "CONCORRENTE" });
    expect(db.reservation.updateMany.mock.calls[0][0].data.cancelReason).toBe("Evento perdido: Concorrente");
  });

  test("perdido exige poder editar reservas", async () => {
    permissoes({ ...TUDO, reservations: ["view"] });
    expect((await mudar({ status: "PERDIDO", lostReason: "PRECO" })).status).toBe(403);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });

  test("perdido depois do não comparecimento não mexe no status da reserva", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, status: "NO_SHOW" });
    expect((await mudar({ status: "PERDIDO", lostReason: "DESISTENCIA" })).status).toBe(200);
    expect(db.reservation.updateMany.mock.calls[0][0].data).not.toHaveProperty("status");
  });

  test("realizado só com a reserva no restaurante", async () => {
    expect((await mudar({ status: "REALIZADO" })).status).toBe(409);
    db.reservation.findUnique.mockResolvedValue({ ...festa, status: "CHEGOU" });
    expect((await mudar({ status: "REALIZADO" })).status).toBe(200);
  });

  test("reserva ou evento alterados no caminho respondem 409", async () => {
    db.reservation.updateMany.mockResolvedValue({ count: 0 });
    expect((await mudar({ status: "APROVADO" })).status).toBe(409);
  });
});

describe("conflito de versão", () => {
  test("versão antiga avisa que a tela está desatualizada", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(eventoCompleto);
    const resposta = await salvar({ ...dados, updatedAt: "2020-01-01T00:00:00.000Z" });
    expect(resposta.status).toBe(409);
    expect(resposta.body.stale).toBe(true);
  });

  test("recusa por regra não é tela desatualizada", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, commercialStatus: "PERDIDO" });
    const resposta = await salvar();
    expect(resposta.status).toBe(409);
    expect(resposta.body.stale).toBeUndefined();
  });
});

describe("tela atrasada num evento perdido por outra pessoa", () => {
  test("versão antiga é avisada antes da regra", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, commercialStatus: "PERDIDO" });
    const resposta = await salvar({ ...dados, updatedAt: "2020-01-01T00:00:00.000Z" });
    expect(resposta.status).toBe(409);
    expect(resposta.body.stale).toBe(true);
  });
});

describe("período só com data final", () => {
  test("o início recua junto, para o intervalo não inverter", async () => {
    db.reservationEvent.findMany.mockResolvedValue([]);
    db.reservation.findMany.mockResolvedValue([]);
    expect((await request(app).get("/reservation-events?to=2020-06-30")).status).toBe(200);
    const { gte, lte } = db.reservationEvent.findMany.mock.calls[0][0].where.reservation.date;
    expect(lte.toISOString().slice(0, 10)).toBe("2020-06-30");
    expect(gte.toISOString().slice(0, 10)).toBe("2020-04-01");
  });
});
