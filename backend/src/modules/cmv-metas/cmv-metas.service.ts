import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { cmvPurchasePredicate } from "../cmv-real/cmv-purchase-base.service.js";
import { getCmvPeriod } from "../cmv-real/cmv-real.service.js";
import { hojeEmSaoPaulo } from "../payroll/extras-comum.js";
import { arredondar, classificarMeta, classificarPedidos, type DetalhePedidos, metaVigente, percentualDe, projetarMes, razaoParaPercentual, validarPercentuais, type MetaVigencia, type Projecao, type StatusMeta } from "./cmv-metas.logic.js";

// Metas de CMV % (compras ÷ faturamento). Só LÊ compras, pedidos e faturamento que já existem;
// a única escrita é na tabela CmvMeta. Segue a visão contábil do CMV (mesma base do CMV Real).

const VISAO = "accounting" as const;
// Pedido que já foi para revisão/aprovação/envio: dinheiro comprometido que ainda não virou nota em Compras.
// Rascunho não conta (ainda não é compromisso). Recebido em parte conta só o que falta receber.
export const STATUS_PEDIDO_COMPROMETIDO = ["EM_REVISAO", "APROVADO", "ENVIADO", "RECEBIDO_PARCIAL"];

/** Pedido parado há mais que isso provavelmente chegou sem vínculo com a nota ou foi esquecido: sai da conta. */
export const JANELA_PEDIDO_DIAS = 30;

/**
 * Valor que ainda falta chegar de um item de pedido (alias poi): o estimado vezes a fração não recebida.
 * O recebido vem das notas ligadas ao pedido; nota lançada sem vínculo não desconta aqui — por isso a janela.
 */
export const valorEmAbertoDoItem = Prisma.sql`COALESCE(poi."totalEstimated" * GREATEST(0, 1 - COALESCE(poi."receivedQuantity", 0) / NULLIF(COALESCE(poi."approvedQuantity", poi."requestedQuantity"), 0)), 0)`;

/** Pedido (alias po) com entrega prevista — ou, sem previsão, a última movimentação — a partir de "desde". */
export const pedidoNaJanela = (desde: Date) =>
  Prisma.sql`COALESCE(po."expectedDeliveryDate", po."sentAt", po."approvedAt", po."sentToReviewAt", po."createdAt") >= ${desde}`;

/** Início da janela de pedidos: hoje (São Paulo) menos JANELA_PEDIDO_DIAS. */
export const inicioDaJanelaDePedidos = (hoje: string) => new Date(paraData(hoje).getTime() - JANELA_PEDIDO_DIAS * 86_400_000);

export class MetaInvalidaError extends Error {}
/** Já existe meta no mesmo escopo e mês: salvar por cima é edição, e o usuário só tem permissão de criar. */
export class SemPermissaoParaEditarMetaError extends Error {}

const num = (v: Prisma.Decimal | bigint | number | null | undefined) => (v == null ? 0 : Number(v));
const isoDia = (d: Date) => d.toISOString().slice(0, 10);
const paraData = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const primeiroDiaDoMes = (ano: number, mes: number) => `${ano}-${String(mes).padStart(2, "0")}-01`;
const ultimoDiaDoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

type LinhaMeta = Awaited<ReturnType<typeof prisma.cmvMeta.findMany>>[number];
export const paraVigencia = (m: LinhaMeta): MetaVigencia => ({
  id: m.id,
  escopo: m.escopo === "SETOR" ? "SETOR" : "GERAL",
  sectorId: m.sectorId,
  alvoPercentual: num(m.alvoPercentual),
  alertaPercentual: num(m.alertaPercentual),
  vigenciaInicio: isoDia(m.vigenciaInicio),
  vigenciaFim: m.vigenciaFim ? isoDia(m.vigenciaFim) : null,
});

// ─── Metas (cadastro) ──────────────────────────────────────────────────────────

export async function listarMetas() {
  const [metas, setores] = await Promise.all([
    prisma.cmvMeta.findMany({ orderBy: [{ escopo: "asc" }, { vigenciaInicio: "desc" }] }),
    prisma.inventorySector.findMany({ where: { isActive: true }, orderBy: [{ countOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
  ]);
  const nomes = new Map(setores.map((s) => [s.id, s.name]));
  return {
    setores,
    metas: metas.map((m) => ({ ...paraVigencia(m), setorNome: m.sectorId ? nomes.get(m.sectorId) ?? null : null, observacao: m.observacao })),
  };
}

export type EntradaMeta = {
  escopo: "GERAL" | "SETOR";
  sectorId: string | null;
  alvoPercentual: number;
  alertaPercentual: number;
  /** yyyy-mm — a vigência sempre começa no dia 1 do mês, como a competência do CMV. */
  inicio: string;
  observacao: string | null;
  userId: string;
  /** Pode salvar por cima de uma meta que já existe (permissão "editar" do CMV Real). */
  podeEditar: boolean;
};

/** Valores de uma meta para o registro de auditoria. */
const resumoDaMeta = (m: LinhaMeta) => ({
  id: m.id,
  escopo: m.escopo,
  sectorId: m.sectorId,
  alvoPercentual: num(m.alvoPercentual),
  alertaPercentual: num(m.alertaPercentual),
  vigenciaInicio: isoDia(m.vigenciaInicio),
  vigenciaFim: m.vigenciaFim ? isoDia(m.vigenciaFim) : null,
  observacao: m.observacao,
});

export type MetaSalva = {
  meta: LinhaMeta;
  /** Como a meta ficou gravada (valores arredondados), para o registro de auditoria. */
  atual: ReturnType<typeof resumoDaMeta>;
  /** Como estavam as metas que este salvamento mudou: a mesma (edição) e/ou a que foi encerrada na véspera. */
  anterior: { editada: ReturnType<typeof resumoDaMeta> | null; encerradas: Array<ReturnType<typeof resumoDaMeta>> };
};

const diaAnterior = (iso: string) => isoDia(new Date(paraData(iso).getTime() - 86_400_000));

/** Grava uma vigência nova. A anterior é encerrada na véspera; a seguinte (se existir) limita o fim desta. */
export async function salvarMeta(entrada: EntradaMeta): Promise<MetaSalva> {
  const erro = validarPercentuais(entrada.alvoPercentual, entrada.alertaPercentual);
  if (erro) throw new MetaInvalidaError(erro);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(entrada.inicio)) throw new MetaInvalidaError("Informe o mês de início da meta.");
  if (entrada.escopo === "SETOR") {
    if (!entrada.sectorId) throw new MetaInvalidaError("Escolha o setor da meta.");
    const setor = await prisma.inventorySector.findUnique({ where: { id: entrada.sectorId }, select: { id: true } });
    if (!setor) throw new MetaInvalidaError("Setor não encontrado.");
  } else if (entrada.sectorId) {
    throw new MetaInvalidaError("Meta geral não tem setor.");
  }

  const inicio = `${entrada.inicio}-01`;
  const sectorId = entrada.escopo === "SETOR" ? entrada.sectorId : null;
  const mesmoEscopo = { escopo: entrada.escopo, sectorId };

  return prisma.$transaction(async (tx) => {
    // Trava por escopo/setor até o fim da transação: dois salvamentos simultâneos (clique duplo, duas abas)
    // passam um de cada vez, e o segundo encontra a meta do primeiro em vez de gravar outra igual.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cmv-meta:${entrada.escopo}:${sectorId ?? ""}`}))::text`;
    const igual = await tx.cmvMeta.findFirst({ where: { ...mesmoEscopo, vigenciaInicio: paraData(inicio) } });
    // Arredonda como o banco guarda, para o registro e a tela mostrarem o valor que de fato ficou.
    const dados = {
      alvoPercentual: arredondar(entrada.alvoPercentual),
      alertaPercentual: arredondar(entrada.alertaPercentual),
      observacao: entrada.observacao,
    };
    if (igual) {
      if (!entrada.podeEditar) throw new SemPermissaoParaEditarMetaError("Já existe meta para este escopo e mês. Alterar uma meta exige a permissão de editar o CMV Real.");
      const meta = await tx.cmvMeta.update({ where: { id: igual.id }, data: dados });
      return { meta, atual: resumoDaMeta(meta), anterior: { editada: resumoDaMeta(igual), encerradas: [] } };
    }
    // Encerra a vigência que estava valendo na véspera do novo início (guardando como estava, para a auditoria).
    const encerrar = { ...mesmoEscopo, vigenciaInicio: { lt: paraData(inicio) }, OR: [{ vigenciaFim: null }, { vigenciaFim: { gte: paraData(inicio) } }] };
    const encerradas = await tx.cmvMeta.findMany({ where: encerrar });
    // Encerrar a meta que vale hoje (ou num mês passado) muda o que o painel mostra: é edição, não criação.
    // Agendar para um mês futuro continua sendo criação.
    if (encerradas.length > 0 && !entrada.podeEditar && entrada.inicio <= hojeEmSaoPaulo().slice(0, 7)) {
      throw new SemPermissaoParaEditarMetaError("Já existe meta valendo neste mês. Trocar a meta do mês atual ou de um mês passado exige a permissão de editar o CMV Real; sem ela, dá para agendar uma meta a partir de um mês futuro.");
    }
    if (encerradas.length > 0) {
      await tx.cmvMeta.updateMany({ where: { id: { in: encerradas.map((m) => m.id) } }, data: { vigenciaFim: paraData(diaAnterior(inicio)) } });
    }
    const seguinte = await tx.cmvMeta.findFirst({ where: { ...mesmoEscopo, vigenciaInicio: { gt: paraData(inicio) } }, orderBy: { vigenciaInicio: "asc" } });
    const meta = await tx.cmvMeta.create({
      data: {
        escopo: entrada.escopo,
        sectorId,
        ...dados,
        vigenciaInicio: paraData(inicio),
        vigenciaFim: seguinte ? paraData(diaAnterior(isoDia(seguinte.vigenciaInicio))) : null,
        createdById: entrada.userId,
      },
    });
    return { meta, atual: resumoDaMeta(meta), anterior: { editada: null, encerradas: encerradas.map(resumoDaMeta) } };
  });
}

/** Apaga uma vigência. A anterior continua encerrada em sua data: o buraco aparece como "sem meta" no painel. */
export async function removerMeta(id: string) {
  const existente = await prisma.cmvMeta.findUnique({ where: { id } });
  if (!existente) return null;
  await prisma.cmvMeta.delete({ where: { id } });
  return existente;
}

// ─── Números do mês ────────────────────────────────────────────────────────────

export async function faturamentoLiquido(inicio: Date, fim: Date) {
  const [row] = await prisma.$queryRaw<Array<{ total: Prisma.Decimal | null }>>`
    SELECT COALESCE(SUM("netAmount"), 0) AS "total"
    FROM "RevenueEntry"
    WHERE "status" <> 'CANCELLED'
      AND "date" >= CAST(${inicio} AS timestamp)
      AND "date" <= CAST(${fim} AS timestamp)
  `;
  return num(row?.total);
}

async function comprasPorSetor(inicio: Date, fim: Date) {
  const rows = await prisma.$queryRaw<Array<{ sectorId: string | null; total: Prisma.Decimal | null }>>`
    SELECT pr."inventorySectorId" AS "sectorId", COALESCE(SUM(pi."totalPrice"), 0) AS "total"
    FROM "Purchase" p
    JOIN "PurchaseItem" pi ON pi."purchaseId" = p."id"
    JOIN "Product" pr ON pr."id" = pi."productId"
    JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
    WHERE p."status" = 'ACTIVE'
      AND ${cmvPurchasePredicate(VISAO)}
      AND p."purchaseDate" >= ${inicio}
      AND p."purchaseDate" <= ${fim}
    GROUP BY pr."inventorySectorId"
  `;
  return new Map(rows.map((r) => [r.sectorId, num(r.total)]));
}

async function pedidosAbertosPorSetor(hoje: string) {
  const rows = await prisma.$queryRaw<Array<{ sectorId: string | null; total: Prisma.Decimal | null }>>`
    SELECT pr."inventorySectorId" AS "sectorId", COALESCE(SUM(${valorEmAbertoDoItem}), 0) AS "total"
    FROM "PurchaseOrder" po
    JOIN "PurchaseOrderItem" poi ON poi."purchaseOrderId" = po."id"
    JOIN "Product" pr ON pr."id" = poi."productId"
    JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
    WHERE po."status" IN (${Prisma.join(STATUS_PEDIDO_COMPROMETIDO)})
      AND ${pedidoNaJanela(inicioDaJanelaDePedidos(hoje))}
      AND ${cmvPurchasePredicate(VISAO)}
    GROUP BY pr."inventorySectorId"
  `;
  return new Map(rows.map((r) => [r.sectorId, num(r.total)]));
}

/** Pedidos de compra com parte de CMV, com a data que decide a janela e o que falta receber. Para o detalhe na tela. */
async function detalheDosPedidos(hoje: string): Promise<DetalhePedidos> {
  const rows = await prisma.$queryRaw<Array<{ id: string; codigo: string; status: string; referencia: Date; totalCmv: Prisma.Decimal | null; faltaCmv: Prisma.Decimal | null }>>`
    SELECT po."id", po."code" AS "codigo", po."status",
      COALESCE(po."expectedDeliveryDate", po."sentAt", po."approvedAt", po."sentToReviewAt", po."createdAt") AS "referencia",
      COALESCE(SUM(poi."totalEstimated"), 0) AS "totalCmv",
      COALESCE(SUM(${valorEmAbertoDoItem}), 0) AS "faltaCmv"
    FROM "PurchaseOrder" po
    JOIN "PurchaseOrderItem" poi ON poi."purchaseOrderId" = po."id"
    JOIN "Product" pr ON pr."id" = poi."productId"
    JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
    WHERE po."status" IN (${Prisma.join([...STATUS_PEDIDO_COMPROMETIDO, "RASCUNHO"])})
      AND ${cmvPurchasePredicate(VISAO)}
    GROUP BY po."id", po."code", po."status"
  `;
  const pedidos = rows.map((r) => ({
    id: r.id, codigo: r.codigo, status: r.status, referencia: isoDia(new Date(r.referencia)),
    totalCmv: arredondar(num(r.totalCmv)), faltaCmv: arredondar(num(r.faltaCmv)),
  }));
  return classificarPedidos(pedidos, STATUS_PEDIDO_COMPROMETIDO, isoDia(inicioDaJanelaDePedidos(hoje)));
}

/** De onde vem o "realizado": o CMV real do ciclo (contagem fechada) ou, sem ciclo, compras ÷ faturamento. */
export type BaseRealizado = "CMV_REAL" | "COMPRAS";

export type LinhaPainel = {
  escopo: "GERAL" | "SETOR";
  sectorId: string | null;
  nome: string;
  meta: { id: string; alvoPercentual: number; alertaPercentual: number } | null;
  compras: number;
  pedidosAbertos: number;
  base: BaseRealizado;
  /** Compras ÷ faturamento do mês, sempre calculado (referência quando a base é o CMV real). */
  comprasSobreFaturamento: number | null;
  realizadoPercentual: number | null;
  status: StatusMeta;
  projecao: Projecao | null;
};

export type HistoricoMes = {
  mes: string; faturamento: number; compras: number; base: BaseRealizado; comprasSobreFaturamento: number | null;
  realizadoPercentual: number | null; alvoPercentual: number | null; status: StatusMeta;
};

type CicloDoMes = { percentual: number; periodo: string; status: string };


/**
 * CMV real do ciclo. Fechado vale pelo valor congelado; aberto é recalculado agora, porque o valor
 * gravado nele fica velho. Sem percentual, devolve null.
 */
async function valorDoCiclo(ciclo: { id: string; name: string; status: string; cmvPercentual: Prisma.Decimal | number | null }): Promise<CicloDoMes | null> {
  let razao = ciclo.cmvPercentual == null ? null : num(ciclo.cmvPercentual);
  if (ciclo.status !== "CLOSED") {
    try {
      razao = (await getCmvPeriod(ciclo.id)).cmvPercentual ?? razao;
    } catch (error) {
      // Sem recálculo, o valor gravado ainda é melhor que nada; a tela mostra o ciclo como "em aberto".
      console.error(`[cmv-metas] recálculo do ciclo ${ciclo.id} falhou; usando o valor gravado:`, error instanceof Error ? error.message : error);
    }
  }
  return razao == null ? null : { percentual: razaoParaPercentual(razao), periodo: ciclo.name, status: ciclo.status };
}

type Intervalo = ReturnType<typeof intervaloDoMes>;

/**
 * Por mês (aaaa-mm): o ciclo que terminou mais tarde dentro do intervalo do mês (o corrente para em hoje),
 * já com o CMV real. Uma consulta para os meses todos.
 */
async function ciclosPorMes(meses: Intervalo[]): Promise<Map<string, CicloDoMes | null>> {
  const ciclos = await prisma.cmvPeriod.findMany({ where: { dataFinal: { gte: meses[0].inicio, lte: meses[meses.length - 1].fim } }, orderBy: { dataFinal: "desc" } });
  const ultimoDoMes = new Map<string, (typeof ciclos)[number]>();
  for (const iv of meses) {
    const c = ciclos.find((x) => x.dataFinal >= iv.inicio && x.dataFinal <= iv.fim);
    if (c) ultimoDoMes.set(iv.inicioIso.slice(0, 7), c);
  }
  const valores = await Promise.all([...ultimoDoMes].map(async ([mes, c]) => [mes, await valorDoCiclo(c)] as const));
  return new Map(valores);
}

/** Soma por mês os totais diários (aaaa-mm-dd), cada mês só até o seu "ateODia": o corrente para em hoje. */
function somarPorMes(porDia: Array<{ dia: string; total: Prisma.Decimal | null }>, meses: Intervalo[]): Map<string, number> {
  return new Map(meses.map((iv) => [
    iv.inicioIso.slice(0, 7),
    porDia.filter((r) => r.dia >= iv.inicioIso && r.dia <= iv.ateODia).reduce((soma, r) => soma + num(r.total), 0),
  ]));
}

async function faturamentoPorMes(meses: Intervalo[]): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ dia: string; total: Prisma.Decimal | null }>>`
    SELECT to_char("date", 'YYYY-MM-DD') AS "dia", COALESCE(SUM("netAmount"), 0) AS "total"
    FROM "RevenueEntry"
    WHERE "status" <> 'CANCELLED'
      AND "date" >= CAST(${meses[0].inicio} AS timestamp)
      AND "date" <= CAST(${meses[meses.length - 1].fim} AS timestamp)
    GROUP BY 1
  `;
  return somarPorMes(rows, meses);
}

/** Mesma base de getCmvPurchaseTotalsByPurchaseDateRange (CMV Real), separada por dia da compra e somada por mês. */
async function comprasCmvPorMes(meses: Intervalo[]): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ dia: string; total: Prisma.Decimal | null }>>`
    SELECT to_char(p."purchaseDate", 'YYYY-MM-DD') AS "dia", COALESCE(SUM(pi."totalPrice"), 0) AS "total"
    FROM "Purchase" p
    JOIN "PurchaseItem" pi ON pi."purchaseId" = p."id"
    JOIN "Product" pr ON pr."id" = pi."productId"
    JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
    WHERE p."status" = 'ACTIVE'
      AND ${cmvPurchasePredicate(VISAO)}
      AND p."purchaseDate" >= ${meses[0].inicio}
      AND p."purchaseDate" <= ${meses[meses.length - 1].fim}
    GROUP BY 1
  `;
  return somarPorMes(rows, meses);
}

export type Painel = {
  mes: string;
  hoje: string;
  /** Dia até onde os números valem: hoje, se o mês é o corrente; senão o último dia do mês. */
  ateODia: string;
  mesCorrente: boolean;
  faturamento: number;
  cmvRealCiclo: { percentual: number; periodo: string; status: string } | null;
  linhas: LinhaPainel[];
  historico: HistoricoMes[];
  /** Quais pedidos entram nos "pedidos em andamento" (estado de hoje, vale para qualquer mês consultado). */
  pedidos: DetalhePedidos;
};

export function intervaloDoMes(ano: number, mes: number, hoje: string) {
  const inicioIso = primeiroDiaDoMes(ano, mes);
  const ultimo = ultimoDiaDoMes(ano, mes);
  const fimMesIso = `${ano}-${String(mes).padStart(2, "0")}-${String(ultimo).padStart(2, "0")}`;
  const mesCorrente = hoje.slice(0, 7) === inicioIso.slice(0, 7);
  const ateODia = mesCorrente ? hoje : fimMesIso;
  const diasDecorridos = Number(ateODia.slice(8, 10));
  return {
    inicio: paraData(inicioIso),
    fim: new Date(`${ateODia}T23:59:59.999Z`),
    inicioIso,
    ateODia,
    mesCorrente,
    diasDecorridos: mesCorrente ? diasDecorridos : ultimo,
    diasNoMes: ultimo,
  };
}

const MESES_NO_HISTORICO = 6;

type NumerosDoMes = { mes: string; inicioIso: string; faturamento: number; compras: number; ciclo: CicloDoMes | null };

/**
 * Faturamento, compras de CMV e ciclo dos 6 meses que terminam no mês pedido: três consultas para o
 * intervalo todo (por dia), em vez de três por mês. Cada mês usa o seu intervalo: o corrente para em hoje.
 */
async function numerosDosMeses(ano: number, mes: number, hoje: string): Promise<NumerosDoMes[]> {
  const meses = Array.from({ length: MESES_NO_HISTORICO }, (_, i) => {
    const d = new Date(Date.UTC(ano, mes - 1 - (MESES_NO_HISTORICO - 1 - i), 1));
    return intervaloDoMes(d.getUTCFullYear(), d.getUTCMonth() + 1, hoje);
  });
  const [fat, compras, ciclos] = await Promise.all([faturamentoPorMes(meses), comprasCmvPorMes(meses), ciclosPorMes(meses)]);
  return meses.map((iv) => {
    const chave = iv.inicioIso.slice(0, 7);
    return { mes: chave, inicioIso: iv.inicioIso, faturamento: fat.get(chave) ?? 0, compras: compras.get(chave) ?? 0, ciclo: ciclos.get(chave) ?? null };
  });
}

function historicoGeral(numeros: NumerosDoMes[], metas: MetaVigencia[]): HistoricoMes[] {
  return numeros.map((n) => {
    const meta = metaVigente(metas, "GERAL", null, n.inicioIso);
    const proxy = percentualDe(n.compras, n.faturamento);
    const realizado = n.ciclo?.percentual ?? proxy;
    return {
      mes: n.mes,
      faturamento: arredondar(n.faturamento),
      compras: arredondar(n.compras),
      base: n.ciclo ? "CMV_REAL" : "COMPRAS",
      comprasSobreFaturamento: proxy,
      realizadoPercentual: realizado,
      alvoPercentual: meta?.alvoPercentual ?? null,
      status: meta ? classificarMeta(realizado, meta.alvoPercentual, meta.alertaPercentual) : "SEM_DADOS",
    };
  });
}

/**
 * Faturamento que entra no ritmo da projeção: até ontem. O salão do dia só entra no ERP à noite, então
 * contar hoje dividiria o faturamento por um dia a mais e projetaria o mês para baixo (e o CMV para cima).
 */
export async function ritmoDoFaturamento(iv: ReturnType<typeof intervaloDoMes>): Promise<{ faturamento: number; dias: number }> {
  const dias = iv.diasDecorridos - 1;
  if (dias <= 0) return { faturamento: 0, dias: 0 };
  const ontem = new Date(`${diaAnterior(iv.ateODia)}T23:59:59.999Z`);
  return { faturamento: await faturamentoLiquido(iv.inicio, ontem), dias };
}

export async function montarPainel(ano: number, mes: number): Promise<Painel> {
  const hoje = hojeEmSaoPaulo();
  const iv = intervaloDoMes(ano, mes, hoje);
  const [linhasMeta, setores, numeros, porSetor, pedidos, detalhePedidos, ritmo] = await Promise.all([
    prisma.cmvMeta.findMany({ orderBy: [{ vigenciaInicio: "asc" }, { createdAt: "asc" }] }),
    prisma.inventorySector.findMany({ where: { isActive: true }, orderBy: [{ countOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    numerosDosMeses(ano, mes, hoje),
    comprasPorSetor(iv.inicio, iv.fim),
    pedidosAbertosPorSetor(hoje),
    detalheDosPedidos(hoje),
    iv.mesCorrente ? ritmoDoFaturamento(iv) : Promise.resolve(null),
  ]);
  const metas = linhasMeta.map(paraVigencia);
  const pedidosTotal = [...pedidos.values()].reduce((a, b) => a + b, 0);
  // O mês pedido é o último do histórico: mesmos números, sem consultar de novo.
  const doMes = numeros[numeros.length - 1];
  const fat = doMes.faturamento;
  const ciclo = doMes.ciclo;

  // Só a linha geral tem CMV real (o ciclo é do restaurante todo); setor segue em compras ÷ faturamento.
  const montar = (escopo: "GERAL" | "SETOR", sectorId: string | null, nome: string, compras: number, abertos: number, cmvReal: number | null = null): LinhaPainel => {
    const meta = metaVigente(metas, escopo, sectorId, iv.ateODia);
    const proxy = percentualDe(compras, fat);
    const base: BaseRealizado = cmvReal != null ? "CMV_REAL" : "COMPRAS";
    const realizado = cmvReal ?? proxy;
    return {
      escopo,
      sectorId,
      nome,
      meta: meta ? { id: meta.id, alvoPercentual: meta.alvoPercentual, alertaPercentual: meta.alertaPercentual } : null,
      compras: arredondar(compras),
      pedidosAbertos: arredondar(abertos),
      base,
      comprasSobreFaturamento: proxy,
      realizadoPercentual: realizado,
      status: meta ? classificarMeta(realizado, meta.alvoPercentual, meta.alertaPercentual) : "SEM_DADOS",
      // Pedidos em aberto só entram na projeção do mês corrente (num mês passado já viraram nota ou foram esquecidos),
      // e a projeção é de compras: com o CMV real do ciclo já fechado não há mais o que projetar.
      // O ritmo do faturamento vai até ontem (ver ritmoDoFaturamento); as compras contam até hoje.
      projecao: meta && ritmo && base === "COMPRAS"
        ? projetarMes({ comprasAteHoje: compras, pedidosAbertos: abertos, faturamentoAteHoje: ritmo.faturamento, diasDecorridos: ritmo.dias, diasNoMes: iv.diasNoMes, alvoPercentual: meta.alvoPercentual })
        : null,
    };
  };

  const linhas: LinhaPainel[] = [montar("GERAL", null, "Geral", doMes.compras, pedidosTotal, ciclo?.percentual ?? null)];
  for (const setor of setores) {
    const compras = porSetor.get(setor.id) ?? 0;
    const abertos = pedidos.get(setor.id) ?? 0;
    // Setor só aparece se tem meta ou movimento: evita um painel cheio de linhas vazias.
    if (metaVigente(metas, "SETOR", setor.id, iv.ateODia) || compras > 0 || abertos > 0) linhas.push(montar("SETOR", setor.id, setor.name, compras, abertos));
  }

  return {
    mes: iv.inicioIso.slice(0, 7),
    hoje,
    ateODia: iv.ateODia,
    mesCorrente: iv.mesCorrente,
    faturamento: arredondar(fat),
    cmvRealCiclo: ciclo,
    linhas,
    historico: historicoGeral(numeros, metas),
    pedidos: detalhePedidos,
  };
}
