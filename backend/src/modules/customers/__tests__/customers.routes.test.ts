import { Prisma } from "@prisma/client";
import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Rotas de clientes com banco de mentira. Nomes e telefones fictícios (repositório público).
vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    customer: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    customerSource: { findUnique: vi.fn(), findMany: vi.fn() },
    customerConsentEvent: { create: vi.fn() },
    user: { findMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));

import { prisma } from "../../../config/database.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { customersRouter } from "../customers.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/customers", customersRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const AGORA = new Date("2026-10-01T15:00:00Z");
const cliente = {
  id: "c1", name: "Cliente Exemplo", nameKey: "cliente exemplo", phone: "+5511900000001", isWhatsapp: true,
  secondaryPhone: null, email: null, birthDay: null, birthMonth: null, birthYear: null, city: null, neighborhood: null,
  sourceId: null, source: null, tags: [], companyName: null, marketingConsent: false, consentAt: null, consentChannel: null,
  consentByUserId: null, notes: null, anonymizedAt: null, createdById: "u1", createdAt: AGORA, updatedAt: AGORA, consentLog: [],
};
const novo = { name: "  Cliente   Exemplo ", phone: "(11) 90000-0001" };
const duplicado = () => new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5", meta: { target: ["phone"] } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  db.customer.findUnique.mockResolvedValue(null);
  db.customer.findMany.mockResolvedValue([]);
  db.customer.count.mockResolvedValue(0);
  db.customer.create.mockImplementation(async ({ data }: { data: object }) => ({ ...cliente, ...data, id: "c1" }));
  db.customer.update.mockImplementation(async ({ data }: { data: object }) => ({ ...cliente, ...data }));
  db.customer.updateMany.mockResolvedValue({ count: 1 });
  db.user.findMany.mockResolvedValue([]);
});

describe("cadastro", () => {
  test("grava o telefone em E.164, o nome sem espaços sobrando e consentimento não", async () => {
    const r = await request(app).post("/customers").send(novo);
    expect(r.status).toBe(201);
    const dados = db.customer.create.mock.calls[0][0].data;
    expect(dados).toMatchObject({ name: "Cliente Exemplo", nameKey: "cliente exemplo", phone: "+5511900000001", createdById: "u1" });
    expect(dados.marketingConsent).toBe(false);
    expect(db.customerConsentEvent.create).not.toHaveBeenCalled();
    expect(r.body).not.toHaveProperty("nameKey");
  });

  test("telefone já cadastrado responde 409 apontando o cliente, sem criar outro", async () => {
    db.customer.findUnique.mockResolvedValue({ id: "c9", name: "Cliente Antigo" });
    const r = await request(app).post("/customers").send(novo);
    expect(r.status).toBe(409);
    expect(r.body.existing).toEqual({ id: "c9", name: "Cliente Antigo" });
    expect(db.customer.create).not.toHaveBeenCalled();
  });

  test("corrida entre dois cadastros do mesmo número também responde 409", async () => {
    db.customer.create.mockRejectedValue(duplicado());
    const r = await request(app).post("/customers").send(novo);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/telefone/i);
  });

  test("com consentimento registra a prova com canal e usuário", async () => {
    const r = await request(app).post("/customers").send({ ...novo, marketingConsent: true, consentChannel: "PRESENCIAL" });
    expect(r.status).toBe(201);
    expect(db.customer.create.mock.calls[0][0].data).toMatchObject({ marketingConsent: true, consentChannel: "PRESENCIAL", consentByUserId: "u1", consentAt: AGORA });
    expect(db.customerConsentEvent.create).toHaveBeenCalledWith({ data: { customerId: "c1", granted: true, channel: "PRESENCIAL", userId: "u1" } });
  });

  test("tags são normalizadas e sem repetição", async () => {
    await request(app).post("/customers").send({ ...novo, tags: [" VIP ", "vip", "Família  grande", ""] });
    expect(db.customer.create.mock.calls[0][0].data.tags).toEqual(["vip", "família grande"]);
  });

  test("a auditoria não recebe nome, telefone, e-mail nem observações", async () => {
    await request(app).post("/customers").send({ ...novo, email: "cliente@exemplo.test", notes: "alergia a camarão" });
    const registrado = JSON.stringify(vi.mocked(auditLog).mock.calls[0][0]);
    expect(registrado).not.toMatch(/90000|Cliente Exemplo|exemplo\.test|camar/i);
    expect(registrado).toContain("CREATE_CUSTOMER");
  });

  test.each([
    [{ phone: "11 90000-0001" }, /name/],
    [{ name: "Cliente" }, /phone/],
    [{ name: "Cliente", phone: "123" }, /DDD/],
    [{ ...novo, secondaryPhone: "123" }, /DDD/],
    [{ ...novo, email: "sem-arroba" }, /email/],
    [{ ...novo, birthDay: 10 }, /dia e o mês/i],
    [{ ...novo, birthDay: 31, birthMonth: 4 }, /aniversário/i],
    [{ ...novo, birthDay: 29, birthMonth: 2, birthYear: 2001 }, /aniversário/i],
    [{ ...novo, birthDay: 1, birthMonth: 1, birthYear: 2090 }, /birthYear/],
    [{ ...novo, birthYear: 1990 }, /dia e o mês/i],
    [{ ...novo, marketingConsent: true }, /canal/i],
    [{ ...novo, tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }, /tags/],
    [{ ...novo, anonymizedAt: "2026-01-01" }, /anonymizedAt/],
  ])("recusa %j", async (corpo, mensagem) => {
    const r = await request(app).post("/customers").send(corpo);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(mensagem);
    expect(db.customer.create).not.toHaveBeenCalled();
  });

  test("aceita 29 de fevereiro sem ano", async () => {
    const r = await request(app).post("/customers").send({ ...novo, birthDay: 29, birthMonth: 2 });
    expect(r.status).toBe(201);
  });

  test("origem inexistente ou desativada é recusada", async () => {
    db.customerSource.findUnique.mockResolvedValue({ id: "s1", isActive: false });
    const r = await request(app).post("/customers").send({ ...novo, sourceId: "s1" });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/origem/i);
  });

  test("sem sessão responde 401", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await request(app).post("/customers").send(novo)).status).toBe(401);
    expect(db.customer.create).not.toHaveBeenCalled();
  });
});

describe("edição", () => {
  const edicao = {
    name: "Cliente Exemplo", phone: "11 90000-0001", isWhatsapp: true, secondaryPhone: null, email: null,
    birthDay: null, birthMonth: null, birthYear: null, city: null, neighborhood: null, sourceId: null,
    tags: [], companyName: null, notes: null, updatedAt: AGORA.toISOString(),
  };

  test("ficha incompleta é recusada, para um campo omitido não apagar o que estava gravado", async () => {
    db.customer.findUnique.mockResolvedValue({ ...cliente, notes: "alergia", tags: ["vip"], isWhatsapp: false });
    const r = await request(app).put("/customers/c1").send({ name: "Cliente Exemplo", phone: "11 90000-0001" });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/isWhatsapp/);
    expect(r.body.message).toMatch(/notes/);
    expect(db.customer.update).not.toHaveBeenCalled();
  });

  test("anonimização que acontece no meio da edição não é desfeita", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    db.customer.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("sumiu", { code: "P2025", clientVersion: "5" }));
    const r = await request(app).put("/customers/c1").send(edicao);
    expect(r.status).toBe(409);
    expect(db.customer.update.mock.calls[0][0].where).toEqual({ id: "c1", anonymizedAt: null, updatedAt: AGORA });
  });

  test("tela desatualizada é recusada e marcada, para uma edição não apagar a outra", async () => {
    db.customer.findUnique.mockResolvedValue({ ...cliente, updatedAt: new Date("2026-10-01T15:05:00Z") });
    const r = await request(app).put("/customers/c1").send(edicao);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ stale: true });
    expect(db.customer.update).not.toHaveBeenCalled();
  });

  test("gravação de outra pessoa no meio do caminho também é recusada como tela desatualizada", async () => {
    db.customer.findUnique.mockResolvedValueOnce(cliente).mockResolvedValue({ ...cliente, updatedAt: new Date("2026-10-01T15:05:00Z") });
    db.customer.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("sumiu", { code: "P2025", clientVersion: "5" }));
    const r = await request(app).put("/customers/c1").send(edicao);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ stale: true });
  });

  test("telefone em uso não é confundido com tela desatualizada", async () => {
    db.customer.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) => (where.id ? cliente : { id: "c9", name: "Cliente Antigo" }));
    const r = await request(app).put("/customers/c1").send({ ...edicao, phone: "11 90000-0002" });
    expect(r.body.stale).toBeUndefined();
  });

  test.each([undefined, "ontem", "2026-10-01T15:00:00+99:99"])("versão %s é recusada", async (updatedAt) => {
    db.customer.findUnique.mockResolvedValue(cliente);
    expect((await request(app).put("/customers/c1").send({ ...edicao, updatedAt })).status).toBe(400);
    expect(db.customer.update).not.toHaveBeenCalled();
  });

  test("a versão não aparece na auditoria como campo alterado", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    await request(app).put("/customers/c1").send(edicao);
    expect(vi.mocked(auditLog).mock.calls[0][0].newValue).toEqual({ campos: [] });
  });

  test("mantém o próprio telefone sem acusar duplicidade", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    expect((await request(app).put("/customers/c1").send(edicao)).status).toBe(200);
  });

  test("não aceita o telefone de outro cliente", async () => {
    db.customer.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) => (where.id ? cliente : { id: "c9", name: "Cliente Antigo" }));
    const r = await request(app).put("/customers/c1").send({ ...edicao, phone: "11 90000-0002" });
    expect(r.status).toBe(409);
    expect(db.customer.update).not.toHaveBeenCalled();
  });

  test("não muda o consentimento por esta rota", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    const r = await request(app).put("/customers/c1").send({ ...edicao, marketingConsent: true });
    expect(r.status).toBe(400);
  });

  test("mantém a origem desativada que o cliente já tinha", async () => {
    db.customer.findUnique.mockResolvedValue({ ...cliente, sourceId: "s1" });
    db.customerSource.findUnique.mockResolvedValue({ id: "s1", isActive: false });
    expect((await request(app).put("/customers/c1").send({ ...edicao, sourceId: "s1" })).status).toBe(200);
  });

  test("a auditoria lista só os nomes dos campos alterados", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    await request(app).put("/customers/c1").send({ ...edicao, city: "Cidade Exemplo" });
    expect(vi.mocked(auditLog).mock.calls[0][0].newValue).toEqual({ campos: ["city"] });
  });

  test.each([[null, 404], [{ ...cliente, anonymizedAt: AGORA, phone: null }, 409]])("cliente %# não é editável", async (achado, status) => {
    db.customer.findUnique.mockResolvedValue(achado);
    expect((await request(app).put("/customers/c1").send(edicao)).status).toBe(status);
    expect(db.customer.update).not.toHaveBeenCalled();
  });
});

describe("consentimento", () => {
  test("conceder grava estado e prova", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    const r = await request(app).put("/customers/c1/consent").send({ granted: true, channel: "WHATSAPP" });
    expect(r.status).toBe(200);
    expect(db.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "c1", marketingConsent: false, anonymizedAt: null },
      data: { marketingConsent: true, consentAt: AGORA, consentChannel: "WHATSAPP", consentByUserId: "u1" },
    });
    expect(db.customerConsentEvent.create).toHaveBeenCalledWith({ data: { customerId: "c1", granted: true, channel: "WHATSAPP", userId: "u1" } });
  });

  test("repetir o mesmo estado não cria prova nova", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    db.customer.updateMany.mockResolvedValue({ count: 0 });
    const r = await request(app).put("/customers/c1/consent").send({ granted: false, channel: "TELEFONE" });
    expect(r.status).toBe(200);
    expect(db.customerConsentEvent.create).not.toHaveBeenCalled();
    expect(auditLog).not.toHaveBeenCalled();
  });

  test.each([{}, { granted: "sim", channel: "SITE" }, { granted: true }, { granted: true, channel: "CARTA" }])("recusa %j", async (corpo) => {
    expect((await request(app).put("/customers/c1/consent").send(corpo)).status).toBe(400);
  });

  test("cliente anonimizado não recebe consentimento", async () => {
    db.customer.findUnique.mockResolvedValue({ ...cliente, anonymizedAt: AGORA });
    expect((await request(app).put("/customers/c1/consent").send({ granted: true, channel: "SITE" })).status).toBe(409);
  });
});

describe("busca e ficha", () => {
  const onde = () => db.customer.findMany.mock.calls[0][0].where;

  test("a lista traz só o que a tela mostra; e-mail e observações ficam na ficha", async () => {
    await request(app).post("/customers/search").send({});
    const { select } = db.customer.findMany.mock.calls[0][0];
    expect(Object.keys(select).sort()).toEqual([
      "birthDay", "birthMonth", "city", "companyName", "id", "isWhatsapp", "marketingConsent", "name", "neighborhood", "phone", "source", "tags",
    ]);
  });

  test("acha pelo telefone secundário e ignora o zero de discagem", async () => {
    await request(app).post("/customers/search").send({ q: "011 90000-0001" });
    expect(onde().OR).toContainEqual({ phone: { contains: "11900000001" } });
    expect(onde().OR).toContainEqual({ secondaryPhone: { contains: "11900000001" } });
  });

  test.each([
    ["post", "/customers", { name: "Cliente\u0000", phone: "11 90000-0001" }],
    ["post", "/customers", { ...novo, notes: "a\u0000b" }],
    ["post", "/customers", { ...novo, tags: ["a\u0000"] }],
    ["post", "/customers/search", { q: "a\u0000" }],
    ["post", "/customers/search", { sourceId: "\u0000" }],
  ] as const)("caractere de controle é recusado (%s %s %#)", async (metodo, rota, corpo) => {
    expect((await request(app)[metodo](rota).send(corpo)).status).toBe(400);
    expect(db.customer.create).not.toHaveBeenCalled();
    expect(db.customer.findMany).not.toHaveBeenCalled();
  });

  test("observações aceitam quebra de linha", async () => {
    expect((await request(app).post("/customers").send({ ...novo, notes: "linha 1\nlinha 2" })).status).toBe(201);
  });

  test("id malformado responde 404 sem chegar ao banco", async () => {
    expect((await request(app).get("/customers/%00")).status).toBe(404);
    expect(db.customer.findUnique).not.toHaveBeenCalled();
  });

  test("por nome ignora acento e caixa", async () => {
    await request(app).post("/customers/search").send({ q: "JOÃO" });
    expect(onde().OR).toContainEqual({ nameKey: { contains: "joao" } });
  });

  test("por pedaço do telefone usa só os dígitos", async () => {
    await request(app).post("/customers/search").send({ q: "90000-00" });
    expect(onde().OR).toContainEqual({ phone: { contains: "9000000" } });
  });

  test("filtros combinam e anonimizados ficam de fora", async () => {
    await request(app).post("/customers/search").send({ tag: "VIP", sourceId: "s1", birthMonth: 3, consent: true });
    expect(onde()).toEqual({ anonymizedAt: null, tags: { has: "vip" }, sourceId: "s1", birthMonth: 3, marketingConsent: true });
  });

  test("pagina com teto", async () => {
    db.customer.count.mockResolvedValue(230);
    const r = await request(app).post("/customers/search").send({ page: 3, pageSize: 50 });
    expect(db.customer.findMany.mock.calls[0][0]).toMatchObject({ skip: 100, take: 50 });
    expect(r.body).toMatchObject({ total: 230, page: 3, pageSize: 50 });
    expect((await request(app).post("/customers/search").send({ pageSize: 500 })).status).toBe(400);
  });

  test("ficha traz a prova de consentimento com o nome de quem registrou", async () => {
    db.customer.findUnique.mockResolvedValue({ ...cliente, consentLog: [{ id: "e1", granted: true, channel: "SITE", userId: "u1", createdAt: AGORA }] });
    db.user.findMany.mockResolvedValue([{ id: "u1", name: "Operador" }]);
    const r = await request(app).get("/customers/c1");
    expect(r.body.consentLog).toEqual([{ granted: true, channel: "SITE", userName: "Operador", createdAt: AGORA.toISOString() }]);
  });

  test("ficha inexistente responde 404", async () => {
    expect((await request(app).get("/customers/zzz")).status).toBe(404);
  });

  test("opções da tela vêm do próprio módulo", async () => {
    db.customerSource.findMany.mockResolvedValue([{ id: "s1", name: "Indicação" }]);
    const r = await request(app).get("/customers/options");
    expect(r.body.sources).toEqual([{ id: "s1", name: "Indicação" }]);
    expect(r.body.channels).toContain("WHATSAPP");
    expect(db.customer.findUnique).not.toHaveBeenCalled();
  });
});
