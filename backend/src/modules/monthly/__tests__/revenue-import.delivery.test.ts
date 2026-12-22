import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

// Planilha de delivery contra um razão que já tem integração: o dia coberto não pode ser
// duplicado nem sobrescrito (99Food contada duas vezes em abr/mai de 2026).
vi.mock("../../../config/database.js", () => ({
  prisma: { $queryRaw: vi.fn(), $transaction: vi.fn() }
}));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));
vi.mock("../../security/security-utils.js", () => ({ auditLog: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { confirmRevenueImport, previewRevenueImport, undoRevenueImportBatch } from "../revenue-import.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
let pasta = "";
let arquivo = "";

beforeAll(async () => {
  // Dentro do tmpdir porque o confirm resolve o arquivo pelo nome, em os.tmpdir().
  pasta = await mkdtemp(path.join(os.tmpdir(), "rev-"));
  arquivo = path.join(os.tmpdir(), `${path.basename(pasta)}.xlsx`);
  const livro = new ExcelJS.Workbook();
  const aba = livro.addWorksheet("Faturamento_Delivery");
  aba.addRow(["", "", "99Food", "", "", "iFood", "", "", "Keeta", "", ""]);
  aba.addRow(["Data", "Dia", "Pedidos", "Ganhos", "TM", "Pedidos", "Ganhos", "TM", "Pedidos", "Ganhos", "TM"]);
  aba.addRow([new Date(Date.UTC(2026, 3, 10)), "sexta", 2, 100, 50, 1, 40, 40, 3, 90, 30]);
  aba.addRow([new Date(Date.UTC(2026, 3, 11)), "sábado", 4, 200, 50, 0, 0, 0, 0, 0, 0]);
  await livro.xlsx.writeFile(arquivo);
});

afterAll(async () => {
  await rm(pasta, { recursive: true, force: true });
  await rm(arquivo, { force: true });
});

const existente = (parcial: Record<string, unknown>) => ({
  id: "e1",
  date: new Date("2026-04-10T12:00:00.000Z"),
  sourcePlatform: "NOVENTA_NOVE",
  importBatchId: null,
  description: null,
  ...parcial
});

const escritas: Array<{ sql: string; valores: unknown[] }> = [];
let linhasNaTransacao: unknown[] | null = null;
let donosNovos: unknown[] = [];
const locks: string[] = [];
const inseridas = () => escritas.filter((e) => e.sql.includes('INSERT INTO "RevenueEntry"'));
const atualizadas = () => escritas.filter((e) => e.sql.includes('UPDATE "RevenueEntry"'));
const competencia = { competenceYear: 2026, competenceMonth: 4, defaultChannel: "Delivery" };
const confirmar = (allowOverwrite = false) =>
  confirmRevenueImport({
    ...competencia,
    importFileId: path.basename(arquivo),
    originalFileName: "abril.xlsx",
    sheetName: null,
    notes: null,
    allowOverwrite,
    overwriteReason: allowOverwrite ? "teste" : null,
    userId: "u1"
  });

beforeEach(() => {
  vi.clearAllMocks();
  escritas.length = 0;
  db.$queryRaw.mockResolvedValue([]);
  linhasNaTransacao = null;
  locks.length = 0;
  donosNovos = [];
  const tx = {
    $queryRaw: vi.fn(async (partes: TemplateStringsArray) => {
      const sql = partes.join("?");
      // A releitura da proteção, já com o lock tomado.
      if (sql.includes('"importBatchId", "description"')) return linhasNaTransacao ?? (await db.$queryRaw());
      if (sql.includes('DISTINCT "importBatchId"')) return donosNovos;
      return [{ id: "e1", date: new Date("2026-04-10T12:00:00.000Z"), status: "ACTIVE" }];
    }),
    $executeRaw: vi.fn(async (partes: TemplateStringsArray, ...valores: unknown[]) => {
      if (partes.join("?").includes("pg_advisory_xact_lock")) locks.push(String(valores[0]));
      else escritas.push({ sql: partes.join("?"), valores });
      return 1;
    })
  };
  db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
});

describe("importação de planilha de delivery com integração no razão", () => {
  test("a prévia informa o que será ignorado e não soma no total", async () => {
    db.$queryRaw.mockResolvedValue([existente({})]);
    const previa = await previewRevenueImport(arquivo, "abril.xlsx", null, competencia);
    expect(previa.previewRows[0].ignoredPlatforms).toEqual(["99Food"]);
    expect(previa.previewRows[0].status).toBe("NEW");
    expect(previa.validation.total99Food).toBe(200);
    expect(previa.validation.totalGross).toBe(330);
    expect(previa.warnings.some((w) => w.message.includes("99Food") && w.message.includes("2026-04-10"))).toBe(true);
  });

  test("o confirm não insere nem sobrescreve o dia coberto, mesmo com substituição ligada", async () => {
    db.$queryRaw.mockResolvedValue([existente({})]);
    const relatorio = await confirmar(true);
    expect(atualizadas()).toHaveLength(0);
    // 10/04: iFood e Keeta; 11/04: as três.
    expect(inseridas()).toHaveLength(5);
    expect(relatorio.totalGross).toBe(330);
    expect(relatorio.warnings.some((w) => w.message.includes("99Food"))).toBe(true);
  });

  test("linha de planilha com rótulo da integração continua sendo substituível", async () => {
    db.$queryRaw.mockResolvedValue([existente({ sourcePlatform: "99Food", importBatchId: "lote-antigo" })]);
    await expect(confirmar(false)).rejects.toThrow("ja importados");
    await confirmar(true);
    expect(atualizadas()).toHaveLength(1);
    expect(inseridas()).toHaveLength(5);
  });

  test("quando tudo já está coberto, nada é gravado e o motivo é informado", async () => {
    const dias = ["2026-04-10", "2026-04-11"];
    db.$queryRaw.mockResolvedValue(
      dias.flatMap((dia) =>
        ["NOVENTA_NOVE", "IFOOD", "Keeta"].map((p) =>
          existente({ id: `${p}-${dia}`, date: new Date(`${dia}T12:00:00.000Z`), sourcePlatform: p })
        )
      )
    );
    await expect(confirmar(true)).rejects.toThrow("Nada a importar");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test("linha com data fora da competência escolhida é ignorada, não importada sem proteção", async () => {
    await expect(previewRevenueImport(arquivo, "abril.xlsx", null, { ...competencia, competenceMonth: 9 }))
      .rejects.toThrow("nenhuma data valida");
  });

  test("integração que grava entre a prévia e a confirmação é respeitada", async () => {
    linhasNaTransacao = [existente({})];
    const relatorio = await confirmar(true);
    expect(locks).toEqual(["keeta-import", "ifood-import"]);
    expect(inseridas()).toHaveLength(5);
    expect(relatorio.totalGross).toBe(330);
  });

  test("não desfaz lote cujas linhas já foram sobrescritas por um mais novo", async () => {
    db.$queryRaw
      .mockResolvedValueOnce([{ id: "lote-a" }])
      .mockResolvedValueOnce([{ id: "c1", action: "CREATED", entryId: "e1", previousData: null, newData: null }]);
    donosNovos = [{ importBatchId: "lote-b" }];
    await expect(undoRevenueImportBatch("lote-a", { userId: "u1" })).rejects.toThrow("mais nova");
    expect(escritas).toHaveLength(0);
  });

  test("desfazer não reativa linha que foi cancelada depois da importação", async () => {
    db.$queryRaw
      .mockResolvedValueOnce([{ id: "lote-a" }])
      .mockResolvedValueOnce([{ id: "c1", action: "UPDATED", entryId: "e1", previousData: { date: "2026-04-10T12:00:00.000Z", status: "ACTIVE" }, newData: null }]);
    await undoRevenueImportBatch("lote-a", { userId: "u1" });
    const [restauracao] = atualizadas();
    for (const campo of ["status", "cancelledAt", "cancelledByUserId", "cancellationReason"]) {
      expect(restauracao.sql).toContain(`"${campo}" = CASE WHEN "status" = 'CANCELLED' THEN "${campo}" ELSE`);
    }
  });
});
