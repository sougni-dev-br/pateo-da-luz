import { beforeEach, describe, expect, test, vi } from "vitest";

// Qual linha de Salao do dia o sync do Agile assume. A adocao de lancamento de outra
// origem e a correcao da dupla contagem de abril/maio de 2026 (planilha + Agile no mesmo
// dia) e precisa continuar valendo para linha manual/planilha. O prisma e mocado: o
// teste confere o SQL enviado e a decisao tomada a partir das linhas que a busca devolve.
vi.mock("../../../../config/database.js", () => {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
    agileSaleItem: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }), createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    agileSale: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }), createMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]) }
  };
  const prisma = { $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)), __tx: tx };
  return { prisma };
});
vi.mock("../../../security/security-utils.js", () => ({ auditLog: vi.fn() }));
vi.mock("../../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { prisma } from "../../../../config/database.js";
import { assertPeriodWritableForDate } from "../../../cmv-real/cmv-real.service.js";
import { auditLog } from "../../../security/security-utils.js";
import { importAgileSync } from "../agile-sync.service.js";
import { agileSyncPayloadSchema } from "../agile-sync.types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;

const DIA = "2026-08-19";
const payload = () =>
  agileSyncPayloadSchema.parse({
    periodoInicio: DIA,
    periodoFim: DIA,
    vendas: [{
      nrseqvenda: "1", dt_movimento: DIA, turno: "Almoço", situacao_da_venda: "RECEBIDA",
      qtd_pessoas: 2, vl_total: 100, vl_servico_inf: 10
    }],
    pagamentos: [],
    itens: []
  });

type Chamada = { sql: string; valores: unknown[] };
const chamadas = (fn: ReturnType<typeof vi.fn>): Chamada[] =>
  fn.mock.calls.map(([strings, ...valores]) => ({ sql: (strings as readonly string[]).join("?"), valores }));

const buscas = () => chamadas(db.__tx.$queryRaw).filter((c) => c.sql.includes('FROM "RevenueEntry"'));
const updates = () => chamadas(db.__tx.$executeRaw).filter((c) => c.sql.includes('UPDATE "RevenueEntry"'));
const inserts = () => chamadas(db.__tx.$executeRaw).filter((c) => c.sql.includes('INSERT INTO "RevenueEntry"'));
const adocoes = () => vi.mocked(auditLog).mock.calls.filter(([a]) => a.action === "AGILE_ADOPTED_EXISTING_REVENUE");

function buscaDevolve(linhas: Array<{ id: string; sourcePlatform: string | null; grossAmount: string }>) {
  db.__tx.$queryRaw.mockImplementation(async (strings: readonly string[]) =>
    strings.join("?").includes('FROM "RevenueEntry"') ? linhas : []
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(assertPeriodWritableForDate).mockResolvedValue(undefined);
  db.__tx.$queryRaw.mockResolvedValue([]);
});

describe("importAgileSync — qual linha de Salao o sync assume (caracterizacao)", () => {
  test("sem linha no dia: insere uma linha nova AGILE_PDV", async () => {
    const r = await importAgileSync(payload());

    expect(inserts()).toHaveLength(1);
    expect(inserts()[0].valores).toContain("AGILE_PDV");
    expect(updates()).toHaveLength(0);
    expect(r.diasCriados).toBe(1);
    expect(adocoes()).toHaveLength(0);
  });

  test("linha AGILE_PDV no dia: atualiza a propria linha, sem aviso de adocao", async () => {
    buscaDevolve([{ id: "agile-1", sourcePlatform: "AGILE_PDV", grossAmount: "80" }]);

    const r = await importAgileSync(payload());

    expect(updates()).toHaveLength(1);
    expect(updates()[0].valores).toContain("agile-1");
    expect(inserts()).toHaveLength(0);
    expect(r.diasAtualizados).toBe(1);
    expect(r.avisos.join(" ")).not.toMatch(/assumidos/);
    expect(adocoes()).toHaveLength(0);
  });

  test.each([
    ["manual (sem origem)", null, "(manual)"],
    ["planilha", "planilha", "planilha"]
  ])("linha %s no dia: adota, avisa e audita a origem e o valor anteriores", async (_rotulo, origem, rotulo) => {
    buscaDevolve([{ id: "outra-1", sourcePlatform: origem, grossAmount: "70" }]);

    const r = await importAgileSync(payload());

    expect(updates()).toHaveLength(1);
    expect(updates()[0].valores).toContain("outra-1");
    expect(updates()[0].valores).toContain("AGILE_PDV");
    expect(inserts()).toHaveLength(0);
    expect(r.avisos.join(" ")).toMatch(/1 dia\(s\) ja tinham lancamento de outra origem e foram assumidos/);
    expect(adocoes()).toHaveLength(1);
    expect(adocoes()[0][0].newValue).toMatchObject({
      dias: 1,
      lancamentos: [{ data: DIA, origemAnterior: rotulo, valorAnterior: "70" }]
    });
  });

  test("a busca olha o dia inteiro, o canal Salao e ignora linha cancelada", async () => {
    await importAgileSync(payload());

    const [busca] = buscas();
    expect(busca.sql).toMatch(/"date" >= \? AND "date" < \?/);
    expect(busca.sql).toMatch(/"channel" = \?/);
    expect(busca.valores).toContain("Salão");
    expect(busca.sql).toMatch(/"status" <> 'CANCELLED'/);
  });
});

// A linha do PDV nativo e a outra metade do Salao num dia misto: o total do dia e
// AGILE_PDV + PDV_NATIVO, e cada venda vive num sistema so. Adotar a linha nativa
// apagaria a receita dela. Decisao do dono do produto, opcao (a), 07/12/2026.
describe("importAgileSync — nao adota a linha do PDV nativo", () => {
  test("a busca exclui PDV_NATIVO sem deixar de enxergar linha sem origem", async () => {
    await importAgileSync(payload());

    const [busca] = buscas();
    expect(busca.sql).toMatch(/"sourcePlatform" IS DISTINCT FROM \?/);
    expect(busca.valores).toContain("PDV_NATIVO");
  });

  test("so existe a linha nativa no dia: cria a linha AGILE_PDV ao lado e nao toca na nativa", async () => {
    // Com a exclusao no SQL, o banco nao devolve a linha nativa.
    buscaDevolve([]);

    const r = await importAgileSync(payload());

    expect(inserts()).toHaveLength(1);
    expect(inserts()[0].valores).toContain("AGILE_PDV");
    expect(updates()).toHaveLength(0);
    expect(r.avisos.join(" ")).not.toMatch(/assumidos/);
    expect(adocoes()).toHaveLength(0);
  });

  test("desempate fixo: a linha do proprio Agile primeiro, mesmo havendo linha sem origem", async () => {
    await importAgileSync(payload());

    const [busca] = buscas();
    // `= 'AGILE_PDV'` da NULL para linha sem origem, e NULL vem primeiro em DESC no
    // Postgres: a linha manual passaria na frente da do Agile.
    expect(busca.sql).toMatch(/ORDER BY \("sourcePlatform" IS NOT DISTINCT FROM \?\) DESC, "createdAt" ASC, "id" ASC/);
  });
});

describe("importAgileSync — busca (sanidade do conjunto)", () => {
  test("linha ativa no dia: uma unica busca de RevenueEntry", async () => {
    buscaDevolve([{ id: "agile-1", sourcePlatform: "AGILE_PDV", grossAmount: "80" }]);

    await importAgileSync(payload());

    expect(buscas()).toHaveLength(1);
    expect(buscas()[0].sql).toMatch(/LIMIT 1/);
  });

  test("sem linha ativa: a segunda busca so verifica se o dia foi cancelado", async () => {
    await importAgileSync(payload());

    expect(buscas()).toHaveLength(2);
    expect(buscas()[1].sql).toMatch(/"status" = 'CANCELLED'/);
  });
});

describe("importAgileSync — dia cancelado no ERP", () => {
  test("sem linha ativa e com linha AGILE_PDV cancelada: não recria, e avisa", async () => {
    db.__tx.$queryRaw.mockImplementation(async (strings: readonly string[]) =>
      strings.join("?").includes(`"status" = 'CANCELLED'`) ? [{ id: "cancelada-1" }] : []
    );

    const r = await importAgileSync(payload());

    expect(inserts()).toHaveLength(0);
    expect(updates()).toHaveLength(0);
    expect(r.diasCriados).toBe(0);
    expect(r.avisos.join(" ")).toMatch(/cancelad.*2026-08-19/);
  });
});
