import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));
vi.mock("../cmv-metas-pedido.service.js", () => ({ impactoDoPedido: vi.fn(), PedidoNaoEncontradoError: class extends Error {} }));
vi.mock("../cmv-metas-visoes.service.js", () => ({ montarVisoes: vi.fn() }));
vi.mock("../cmv-metas-analise.service.js", () => ({ montarAnaliseDoPeriodo: vi.fn() }));
vi.mock("../cmv-metas.service.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../cmv-metas.service.js")>();
  return {
    MetaInvalidaError: real.MetaInvalidaError,
    SemPermissaoParaEditarMetaError: real.SemPermissaoParaEditarMetaError,
    PeriodoInvalidoError: real.PeriodoInvalidoError,
    salvarMeta: vi.fn(), listarMetas: vi.fn(), montarPainel: vi.fn(), montarPeriodo: vi.fn(), removerMeta: vi.fn(),
  };
});

import { userHasPermission } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { montarPeriodo, PeriodoInvalidoError, salvarMeta, SemPermissaoParaEditarMetaError } from "../cmv-metas.service.js";
import { cmvMetasRouter } from "../cmv-metas.routes.js";
import { montarAnaliseDoPeriodo } from "../cmv-metas-analise.service.js";

const app = express();
app.use(express.json());
app.use("/metas", cmvMetasRouter);

const corpo = { escopo: "GERAL", alvoPercentual: 30, alertaPercentual: 27, inicio: "2026-12" };
const gravada = { id: "novo", escopo: "GERAL", sectorId: null, alvoPercentual: 30, alertaPercentual: 27, vigenciaInicio: "2026-12-01", vigenciaFim: null, observacao: null };
const anterior = { id: "m1", escopo: "GERAL", sectorId: null, alvoPercentual: 32, alertaPercentual: 29, vigenciaInicio: "2026-12-01", vigenciaFim: null, observacao: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", role: "USER" } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true);
});

describe("POST /metas", () => {
  test("passa ao serviço se o usuário pode editar, pela permissão do CMV Real (nunca pelo cargo)", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    vi.mocked(salvarMeta).mockResolvedValue({ meta: { id: "novo" }, atual: gravada, anterior: { editada: null, encerradas: [] } } as never);
    const r = await request(app).post("/metas").send(corpo);
    expect(r.status).toBe(201);
    expect(userHasPermission).toHaveBeenCalledWith(expect.objectContaining({ id: "u1" }), "cmv-metas", "edit");
    expect(vi.mocked(salvarMeta).mock.calls[0][0]).toMatchObject({ podeEditar: false, userId: "u1" });
  });

  test("salvar por cima sem permissão de editar responde 403 e não audita", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    vi.mocked(salvarMeta).mockRejectedValue(new SemPermissaoParaEditarMetaError("Alterar uma meta exige a permissão de editar o CMV Real."));
    const r = await request(app).post("/metas").send(corpo);
    expect(r.status).toBe(403);
    expect(r.body.message).toContain("editar");
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("edição grava o valor anterior no registro de auditoria", async () => {
    vi.mocked(salvarMeta).mockResolvedValue({ meta: { id: "m1" }, atual: gravada, anterior: { editada: anterior, encerradas: [] } } as never);
    const r = await request(app).post("/metas").send(corpo);
    expect(r.status).toBe(200);
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: "UPDATE_CMV_GOAL", entityId: "m1", previousValue: { editada: anterior, encerradas: [] },
    }));
  });

  test("meta nova que encerra a anterior registra como a anterior estava", async () => {
    vi.mocked(salvarMeta).mockResolvedValue({ meta: { id: "novo" }, atual: gravada, anterior: { editada: null, encerradas: [anterior] } } as never);
    await request(app).post("/metas").send(corpo);
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "SAVE_CMV_GOAL", previousValue: { editada: null, encerradas: [anterior] } }));
  });

  test("meta nova sem nada antes não inventa valor anterior", async () => {
    vi.mocked(salvarMeta).mockResolvedValue({ meta: { id: "novo" }, atual: gravada, anterior: { editada: null, encerradas: [] } } as never);
    await request(app).post("/metas").send(corpo);
    expect(vi.mocked(auditLog).mock.calls[0][0].previousValue).toBeUndefined();
    // O registro guarda o valor que ficou no banco, não o digitado.
    expect(vi.mocked(auditLog).mock.calls[0][0].newValue).toEqual(gravada);
  });
});

describe("GET /metas/periodo", () => {
  test("passa de e até ao serviço", async () => {
    vi.mocked(montarPeriodo).mockResolvedValue({ de: "2026-07", ate: "2026-09" } as never);
    const r = await request(app).get("/metas/periodo?de=2026-07&ate=2026-09");
    expect(r.status).toBe(200);
    expect(montarPeriodo).toHaveBeenCalledWith("2026-07", "2026-09");
  });

  test("mês mal escrito responde 400 sem consultar", async () => {
    const r = await request(app).get("/metas/periodo?de=2026-7&ate=2026-09");
    expect(r.status).toBe(400);
    expect(montarPeriodo).not.toHaveBeenCalled();
  });

  test("período recusado pelo serviço vira 400 com a mensagem dele", async () => {
    vi.mocked(montarPeriodo).mockRejectedValue(new PeriodoInvalidoError("Escolha até 24 meses."));
    const r = await request(app).get("/metas/periodo?de=2024-01&ate=2026-11");
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Escolha até 24 meses.");
  });
});

describe("GET /metas/periodo/analise", () => {
  test("mesma validação do período e passa de/até ao serviço da análise", async () => {
    vi.mocked(montarAnaliseDoPeriodo).mockResolvedValue({ de: "2026-07" } as never);
    expect((await request(app).get("/metas/periodo/analise?de=2026-07&ate=2026-09")).status).toBe(200);
    expect(montarAnaliseDoPeriodo).toHaveBeenCalledWith("2026-07", "2026-09");
    expect((await request(app).get("/metas/periodo/analise?de=x&ate=2026-09")).status).toBe(400);
    vi.mocked(montarAnaliseDoPeriodo).mockRejectedValue(new PeriodoInvalidoError("Escolha até 24 meses."));
    const r = await request(app).get("/metas/periodo/analise?de=2024-01&ate=2026-11");
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Escolha até 24 meses.");
  });
});
