import { beforeEach, describe, expect, test, vi } from "vitest";

const tx = {
  $queryRaw: vi.fn(),
  cmvMeta: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
};
vi.mock("../../../config/database.js", () => ({
  prisma: {
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    inventorySector: { findUnique: vi.fn() },
    cmvMeta: { findUnique: vi.fn(), delete: vi.fn() },
  },
}));

vi.mock("../../payroll/extras-comum.js", () => ({ hojeEmSaoPaulo: () => "2026-11-27" }));

import { prisma } from "../../../config/database.js";
import { MetaInvalidaError, removerMeta, salvarMeta, SemPermissaoParaEditarMetaError, type EntradaMeta } from "../cmv-metas.service.js";

const base: EntradaMeta = { escopo: "GERAL", divisao: null, alvoPercentual: 30, alertaPercentual: 27, inicio: "2026-12", observacao: null, userId: "u1", podeEditar: true };

const linha = (id: string, alvo: number, inicio: string, fim: string | null = null) => ({
  id, escopo: "GERAL", sectorId: null, alvoPercentual: alvo, alertaPercentual: alvo - 3, observacao: null,
  vigenciaInicio: new Date(`${inicio}T00:00:00.000Z`), vigenciaFim: fim ? new Date(`${fim}T00:00:00.000Z`) : null,
});

beforeEach(() => {
  vi.clearAllMocks();
  tx.cmvMeta.findFirst.mockResolvedValue(null);
  tx.cmvMeta.findMany.mockResolvedValue([]);
  // Devolvem a linha como o banco devolveria: com os dados gravados.
  tx.cmvMeta.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "novo", sectorId: null, vigenciaFim: null, observacao: null, ...data }));
  tx.cmvMeta.update.mockImplementation(async ({ data }: { data: object }) => ({ ...linha("igual", 30, "2026-12-01"), ...data }));
});

describe("salvarMeta", () => {
  test("recusa alerta acima da meta sem tocar no banco", async () => {
    await expect(salvarMeta({ ...base, alertaPercentual: 31 })).rejects.toBeInstanceOf(MetaInvalidaError);
    expect(tx.cmvMeta.create).not.toHaveBeenCalled();
  });

  test("recusa mês de início inválido", async () => {
    await expect(salvarMeta({ ...base, inicio: "2026-13" })).rejects.toBeInstanceOf(MetaInvalidaError);
  });

  test("meta de divisão exige uma das cinco divisões", async () => {
    await expect(salvarMeta({ ...base, escopo: "DIVISAO", divisao: null })).rejects.toThrow("Escolha a divisão da meta.");
    await expect(salvarMeta({ ...base, escopo: "DIVISAO", divisao: "COZINHA_FRIA" })).rejects.toBeInstanceOf(MetaInvalidaError);
  });

  test("meta geral não aceita divisão", async () => {
    await expect(salvarMeta({ ...base, divisao: "BAR" })).rejects.toThrow("Meta geral não tem divisão.");
  });

  test("meta de divisão grava a divisão e trava por ela, sem misturar com a geral", async () => {
    await salvarMeta({ ...base, escopo: "DIVISAO", divisao: "BUFFET" });
    expect(tx.cmvMeta.create.mock.calls[0][0].data).toMatchObject({ escopo: "DIVISAO", divisao: "BUFFET" });
    expect(tx.$queryRaw.mock.calls[0][1]).toBe("cmv-meta:DIVISAO:BUFFET");
    expect(tx.cmvMeta.findFirst.mock.calls[0][0].where).toMatchObject({ escopo: "DIVISAO", sectorId: null, divisao: "BUFFET" });
  });

  test("vigência nova encerra a anterior na véspera do início e devolve como ela estava, para a auditoria", async () => {
    tx.cmvMeta.findMany.mockResolvedValue([linha("antiga", 32, "2026-01-01")]);
    const { anterior } = await salvarMeta(base);
    const encerra = tx.cmvMeta.updateMany.mock.calls[0][0];
    expect(encerra.where).toEqual({ id: { in: ["antiga"] } });
    expect(encerra.data.vigenciaFim.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(anterior).toEqual({ editada: null, encerradas: [expect.objectContaining({ id: "antiga", alvoPercentual: 32, vigenciaFim: null })] });
    const criada = tx.cmvMeta.create.mock.calls[0][0].data;
    expect(criada.vigenciaInicio.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(criada.vigenciaFim).toBeNull();
    expect(criada.createdById).toBe("u1");
  });

  test("com vigência futura já cadastrada, a nova termina na véspera dela", async () => {
    tx.cmvMeta.findFirst
      .mockResolvedValueOnce(null) // não há vigência com o mesmo início
      .mockResolvedValueOnce({ vigenciaInicio: new Date("2027-03-01T00:00:00.000Z") });
    await salvarMeta(base);
    const criada = tx.cmvMeta.create.mock.calls[0][0].data;
    expect(criada.vigenciaFim.toISOString().slice(0, 10)).toBe("2027-02-28");
  });

  test("mesmo escopo e mesmo início atualiza em vez de duplicar, guardando o valor de antes", async () => {
    tx.cmvMeta.findFirst.mockResolvedValueOnce(linha("igual", 30, "2026-12-01"));
    const { anterior } = await salvarMeta({ ...base, alvoPercentual: 28, alertaPercentual: 25 });
    expect(tx.cmvMeta.update).toHaveBeenCalledOnce();
    expect(tx.cmvMeta.create).not.toHaveBeenCalled();
    expect(tx.cmvMeta.updateMany).not.toHaveBeenCalled();
    expect(anterior.editada).toMatchObject({ id: "igual", alvoPercentual: 30, alertaPercentual: 27, vigenciaInicio: "2026-12-01" });
  });

  test("sem permissão de editar, não salva por cima de meta existente", async () => {
    tx.cmvMeta.findFirst.mockResolvedValueOnce(linha("igual", 30, "2026-12-01"));
    await expect(salvarMeta({ ...base, podeEditar: false })).rejects.toBeInstanceOf(SemPermissaoParaEditarMetaError);
    expect(tx.cmvMeta.update).not.toHaveBeenCalled();
  });

  test("sem permissão de editar, não troca a meta que vale no mês atual (encerrar a vigente é edição)", async () => {
    tx.cmvMeta.findMany.mockResolvedValue([linha("vigente", 30, "2026-01-01")]);
    await expect(salvarMeta({ ...base, inicio: "2026-11", podeEditar: false })).rejects.toBeInstanceOf(SemPermissaoParaEditarMetaError);
    expect(tx.cmvMeta.updateMany).not.toHaveBeenCalled();
    expect(tx.cmvMeta.create).not.toHaveBeenCalled();
  });

  test("sem permissão de editar, agenda meta para mês futuro mesmo encerrando a vigente", async () => {
    tx.cmvMeta.findMany.mockResolvedValue([linha("vigente", 30, "2026-01-01")]);
    await salvarMeta({ ...base, inicio: "2026-12", podeEditar: false });
    expect(tx.cmvMeta.create).toHaveBeenCalledOnce();
  });

  test("devolve a meta como ficou gravada, para a auditoria", async () => {
    tx.cmvMeta.create.mockResolvedValue({ ...linha("novo", 30, "2026-12-01"), alertaPercentual: 27 });
    const { atual } = await salvarMeta({ ...base, alvoPercentual: 29.999 });
    expect(atual).toMatchObject({ id: "novo", alvoPercentual: 30, vigenciaInicio: "2026-12-01" });
  });

  test("sem permissão de editar, ainda cria meta nova", async () => {
    await salvarMeta({ ...base, podeEditar: false });
    expect(tx.cmvMeta.create).toHaveBeenCalledOnce();
  });

  test("percentual abaixo de 0,01% é recusado com mensagem, e o valor gravado é o arredondado", async () => {
    await expect(salvarMeta({ ...base, alvoPercentual: 0.004, alertaPercentual: 0.004 })).rejects.toBeInstanceOf(MetaInvalidaError);
    await salvarMeta({ ...base, alvoPercentual: 29.999, alertaPercentual: 27.004 });
    expect(tx.cmvMeta.create.mock.calls[0][0].data).toMatchObject({ alvoPercentual: 30, alertaPercentual: 27 });
  });

  test("trava o escopo antes de procurar a meta, para clique duplo não gravar duas", async () => {
    await salvarMeta(base);
    const [sql, chave] = tx.$queryRaw.mock.calls[0];
    expect((sql as string[]).join("?")).toContain("pg_advisory_xact_lock");
    expect(chave).toBe("cmv-meta:GERAL:");
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.cmvMeta.findFirst.mock.invocationCallOrder[0]);
  });
});

describe("removerMeta", () => {
  test("devolve null quando não existe, sem apagar nada", async () => {
    (prisma.cmvMeta.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    expect(await removerMeta("nada")).toBeNull();
    expect(prisma.cmvMeta.delete).not.toHaveBeenCalled();
  });

  test("apaga e devolve a linha removida", async () => {
    (prisma.cmvMeta.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "m1" });
    expect(await removerMeta("m1")).toEqual({ id: "m1" });
    expect(prisma.cmvMeta.delete).toHaveBeenCalledWith({ where: { id: "m1" } });
  });
});
