import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Busca e exportação. Nomes e telefones fictícios (repositório público).
vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("../../reservations/__tests__/fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { AGORA, prepararBanco } from "../../reservations/__tests__/fake-db.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { customersRouter } from "../customers.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/customers", customersRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const linha = {
  name: "Cliente Exemplo", phone: "+5511900000001", isWhatsapp: true, email: "cliente@exemplo.test", birthDay: 5, birthMonth: 3,
  city: "Cidade Exemplo", neighborhood: null, companyName: null, source: { name: "Instagram" }, tags: ["vip", "almoço"],
  consentAt: new Date("2026-10-01T02:00:00Z"), consentChannel: "WHATSAPP",
};
const exportar = (corpo: object = {}) => request(app).post("/customers/export").send(corpo);
const buscar = (corpo: object = {}) => request(app).post("/customers/search").send(corpo);
const linhasDe = (texto: string) => texto.replace(/^\uFEFF/, "").split("\r\n");

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "ADMIN", mustChangePassword: false } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true as never);
  prepararBanco(db);
  db.customer.findMany.mockResolvedValue([linha]);
  db.customer.count.mockResolvedValue(0);
});

describe("exportação", () => {
  test("só quem consentiu e não foi anonimizado", async () => {
    expect((await exportar()).status).toBe(200);
    expect(db.customer.findMany.mock.calls[0][0].where).toMatchObject({ anonymizedAt: null, marketingConsent: true });
  });

  test.each([{ consent: false }, { page: 2 }, { pageSize: 10 }, { marketingConsent: false }, { anonymizedAt: null }])(
    "o corpo não afrouxa o filtro: %j", async (corpo) => {
      expect((await exportar(corpo)).status).toBe(400);
      expect(db.customer.findMany).not.toHaveBeenCalled();
    });

  test("entrega CSV com BOM, cabeçalho, telefone legível e sem anotações", async () => {
    const r = await exportar();
    expect(r.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(r.headers["content-disposition"]).toBe("attachment; filename=clientes-marketing-2026-10-10.csv");
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.text.startsWith("\uFEFF")).toBe(true);
    const [cabecalho, primeira] = linhasDe(r.text);
    expect(cabecalho).toBe(['"Nome"', '"Telefone"', '"WhatsApp"', '"E-mail"', '"Aniversário"', '"Cidade"', '"Bairro"', '"Empresa"', '"Origem"', '"Tags"', '"Consentimento em"', '"Canal"'].join(";"));
    expect(primeira).toBe('"Cliente Exemplo";"(11) 90000-0001";"Sim";"cliente@exemplo.test";"05/03";"Cidade Exemplo";"";"";"Instagram";"vip, almoço";"30/09/2026";"WhatsApp"');
    expect(Object.keys(db.customer.findMany.mock.calls[0][0].select)).not.toContain("notes");
  });

  test("telefone fixo e estrangeiro", async () => {
    db.customer.findMany.mockResolvedValue([{ ...linha, phone: "+551130000000" }, { ...linha, phone: "+442000000000", birthDay: null, birthMonth: null }]);
    const [, fixo, fora] = linhasDe((await exportar()).text);
    expect(fixo).toContain('"(11) 3000-0000"');
    expect(fora).toContain(`"'+442000000000"`);
  });

  test.each(["=1+1", "+cmd", "-2", "@SUM(A1)", "\tx", "\rx"])("neutraliza fórmula: %j", async (nome) => {
    db.customer.findMany.mockResolvedValue([{ ...linha, name: nome }]);
    expect((await exportar()).text).toContain(`"'${nome}"`);
  });

  test("aspas e ponto e vírgula não quebram a linha", async () => {
    db.customer.findMany.mockResolvedValue([{ ...linha, companyName: 'Empresa "A"; filial' }]);
    expect((await exportar()).text).toContain('"Empresa ""A""; filial"');
  });

  test("registra quem exportou, quantas linhas e quais filtros, sem o conteúdo deles", async () => {
    await exportar({ q: "Cliente Exemplo", tag: "vip" });
    expect(auditLog).toHaveBeenCalledWith({
      userId: "u1", ipAddress: "127.0.0.1", userAgent: "", action: "EXPORT_CUSTOMERS_CSV", entity: "Customer",
      newValue: { linhas: 1, filtros: ["q", "tag"] },
    });
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls)).not.toMatch(/Exemplo|vip|90000/);
  });

  test("sem registro na auditoria, o arquivo não sai", async () => {
    vi.mocked(auditLog).mockRejectedValue(new Error("falhou"));
    const r = await exportar();
    expect(r.status).toBe(500);
    expect(r.text).not.toContain("Cliente");
  });

  test("grande demais pede filtro em vez de cortar calado", async () => {
    db.customer.findMany.mockResolvedValue(Array.from({ length: 20_001 }, () => linha));
    const r = await exportar();
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/filtro/i);
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("sem sessão", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await exportar()).status).toBe(401);
  });
});

describe("filtros que vêm das reservas", () => {
  const where = () => db.customer.findMany.mock.calls[0][0].where;
  const corte = new Date("2026-07-12T00:00:00Z"); // 90 dias antes de 10/10/2026
  const hoje = new Date("2026-10-10T00:00:00Z");
  const inativos = {
    reservations: {
      some: { status: { in: ["CHEGOU", "CONCLUIDA"] } },
      none: { OR: [{ status: { in: ["CHEGOU", "CONCLUIDA"] }, date: { gt: corte } }, { status: { in: ["PRE_RESERVA", "CONFIRMADA"] }, date: { gte: hoje } }] },
    },
  };

  test("inativos: já veio, não vem há X dias e não tem reserva marcada", async () => {
    expect((await buscar({ inactiveDays: 90 })).status).toBe(200);
    expect(where().AND).toEqual([inativos]);
  });

  test("com e sem não comparecimento, combinando com inatividade", async () => {
    await buscar({ inactiveDays: 90, withNoShow: true });
    expect(where().AND).toEqual([inativos, { reservations: { some: { status: "NO_SHOW" } } }]);
    db.customer.findMany.mockClear();
    await buscar({ withNoShow: false });
    expect(where().AND).toEqual([{ reservations: { none: { status: "NO_SHOW" } } }]);
  });

  test("a exportação aceita os mesmos filtros", async () => {
    await exportar({ withNoShow: true });
    expect(where()).toMatchObject({ marketingConsent: true, anonymizedAt: null, AND: [{ reservations: { some: { status: "NO_SHOW" } } }] });
  });

  test.each([["busca", buscar], ["exportação", exportar]])("na %s, exigem acesso a Reservas", async (_nome, chamar) => {
    vi.mocked(userHasPermission).mockResolvedValue(false as never);
    const r = await chamar({ inactiveDays: 30 });
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/Reservas/);
    expect(db.customer.findMany).not.toHaveBeenCalled();
    expect(userHasPermission).toHaveBeenCalledWith(expect.anything(), "reservations", "view");
  });

  test("busca comum não pede acesso a Reservas", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false as never);
    expect((await buscar({ tag: "vip" })).status).toBe(200);
  });

  test.each([{ inactiveDays: 0 }, { inactiveDays: 3651 }, { inactiveDays: 1.5 }, { withNoShow: "sim" }])("recusa %j", async (corpo) => {
    expect((await buscar(corpo)).status).toBe(400);
  });
});
