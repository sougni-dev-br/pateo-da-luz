import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { cmvPurchasePredicate } from "../cmv-real/cmv-purchase-base.service.js";
import { getCmvPeriod } from "../cmv-real/cmv-real.service.js";
import { hojeEmSaoPaulo } from "../payroll/extras-comum.js";
import { DIVISOES, ehDivisao, NOME_DIVISAO, type Divisao } from "./cmv-divisoes.logic.js";
import { carregarIndiceDeRegras, comprasCmvPorProduto, faturamentoDasDivisoes, montarNumerosDasDivisoes, pedidosAbertosPorProduto, type NumerosDasDivisoes } from "./cmv-divisoes.service.js";
import { arredondar, classificarMeta, classificarPedidos, consolidarPeriodo, type ConsolidadoDoPeriodo, type DetalhePedidos, mesesEntre, metaVigente, percentualDe, projetarMes, razaoParaPercentual, validarPercentuais, type MetaVigencia, type Projecao, type StatusMeta } from "./cmv-metas.logic.js";

// Metas de CMV % (compras ÷ faturamento). Só LÊ compras, pedidos e faturamento que já existem;
// a única escrita é na tabela CmvMeta. Segue a visão contábil do CMV (mesma base do CMV Real).

const VISAO = "accounting" as const;
// Regras dos pedidos em andamento: ficam em cmv-pedidos-base.ts (reexportadas aqui para quem já importa daqui).
import { inicioDaJanelaDePedidos, pedidoNaJanela, STATUS_PEDIDO_COMPROMETIDO, valorEmAbertoDoItem } from "./cmv-pedidos-base.js";
export { inicioDaJanelaDePedidos, JANELA_PEDIDO_DIAS, pedidoNaJanela, STATUS_PEDIDO_COMPROMETIDO, valorEmAbertoDoItem } from "./cmv-pedidos-base.js";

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
  escopo: m.escopo === "SETOR" ? "SETOR" : m.escopo === "DIVISAO" ? "DIVISAO" : "GERAL",
  sectorId: m.sectorId,
  divisao: m.divisao,
  alvoPercentual: num(m.alvoPercentual),
  alertaPercentual: num(m.alertaPercentual),
  vigenciaInicio: isoDia(m.vigenciaInicio),
  vigenciaFim: m.vigenciaFim ? isoDia(m.vigenciaFim) : null,
});

// ─── Metas (cadastro) ──────────────────────────────────────────────────────────

// A loja se divide em Cozinha à la carte, Buffet, Pizzaria/Forneria, Bar e Delivery (decisão do dono, 27/11/2026);
// as metas por setor de estoque deram lugar às metas por divisão.
export async function listarMetas() {
  const metas = await prisma.cmvMeta.findMany({ orderBy: [{ escopo: "asc" }, { vigenciaInicio: "desc" }] });
  return {
    divisoes: DIVISOES.map((id) => ({ id, nome: NOME_DIVISAO[id] })),
    metas: metas.map((m) => ({
      ...paraVigencia(m),
      divisaoNome: ehDivisao(m.divisao) ? NOME_DIVISAO[m.divisao] : null,
      observacao: m.observacao,
    })),
  };
}

export type EntradaMeta = {
  escopo: "GERAL" | "DIVISAO";
  divisao: string | null;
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
  divisao: m.divisao,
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
  if (entrada.escopo === "DIVISAO") {
    if (!ehDivisao(entrada.divisao)) throw new MetaInvalidaError("Escolha a divisão da meta.");
  } else if (entrada.divisao) {
    throw new MetaInvalidaError("Meta geral não tem divisão.");
  }

  const inicio = `${entrada.inicio}-01`;
  const divisao = entrada.escopo === "DIVISAO" ? entrada.divisao : null;
  const mesmoEscopo = { escopo: entrada.escopo, sectorId: null, divisao };

  return prisma.$transaction(async (tx) => {
    // Trava por escopo/setor até o fim da transação: dois salvamentos simultâneos (clique duplo, duas abas)
    // passam um de cada vez, e o segundo encontra a meta do primeiro em vez de gravar outra igual.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cmv-meta:${entrada.escopo}:${divisao ?? ""}`}))::text`;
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
        divisao,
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
  escopo: "GERAL" | "DIVISAO";
  divisao: Divisao | null;
  nome: string;
  /** Faturamento líquido da linha no mês: o da loja toda na geral, o da divisão nas divisões. */
  faturamento: number;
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
  realizadoPercentual: number | null; alvoPercentual: number | null; alertaPercentual: number | null; status: StatusMeta;
  /** Notas de compra de CMV lançadas no mês (mês com poucas notas tem compras faltando no ERP). */
  notas: number;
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

export type Intervalo = ReturnType<typeof intervaloDoMes>;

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
function somarPorMes(porDia: Array<{ dia: string; total: Prisma.Decimal | bigint | number | null }>, meses: Intervalo[]): Map<string, number> {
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

/**
 * Mesma base de getCmvPurchaseTotalsByPurchaseDateRange (CMV Real), separada por dia da compra e somada por mês.
 * Conta também as notas (uma nota tem uma data só, então a soma por dia não repete nota).
 */
async function comprasCmvPorMes(meses: Intervalo[]): Promise<{ compras: Map<string, number>; notas: Map<string, number> }> {
  const rows = await prisma.$queryRaw<Array<{ dia: string; total: Prisma.Decimal | null; notas?: bigint | number | null }>>`
    SELECT to_char(p."purchaseDate", 'YYYY-MM-DD') AS "dia", COALESCE(SUM(pi."totalPrice"), 0) AS "total", COUNT(DISTINCT p."id") AS "notas"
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
  return { compras: somarPorMes(rows, meses), notas: somarPorMes(rows.map((r) => ({ dia: r.dia, total: r.notas ?? 0 })), meses) };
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
  /** O que ficou fora das divisões no mês, para a tela avisar (produto sem regra de rateio, faturamento sem divisão). */
  divisoes: {
    comprasSemDivisao: number;
    pedidosSemDivisao: number;
    produtosSemDivisao: number;
    faturamentoNaoDividido: number;
    /** Fatia do delivery no faturamento de comida, que leva a mesma fatia do custo da cozinha e da pizzaria. */
    fatiaDelivery: number | null;
  };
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

export type NumerosDoMes = { mes: string; inicioIso: string; faturamento: number; compras: number; notas: number; ciclo: CicloDoMes | null };

/**
 * Faturamento, compras de CMV e ciclo dos 6 meses que terminam no mês pedido: três consultas para o
 * intervalo todo (por dia), em vez de três por mês. Cada mês usa o seu intervalo: o corrente para em hoje.
 */
async function numerosDosMeses(ano: number, mes: number, hoje: string): Promise<NumerosDoMes[]> {
  return numerosDosIntervalos(Array.from({ length: MESES_NO_HISTORICO }, (_, i) => {
    const d = new Date(Date.UTC(ano, mes - 1 - (MESES_NO_HISTORICO - 1 - i), 1));
    return intervaloDoMes(d.getUTCFullYear(), d.getUTCMonth() + 1, hoje);
  }));
}

export async function numerosDosIntervalos(meses: Intervalo[]): Promise<NumerosDoMes[]> {
  const [fat, compras, ciclos] = await Promise.all([faturamentoPorMes(meses), comprasCmvPorMes(meses), ciclosPorMes(meses)]);
  return meses.map((iv) => {
    const chave = iv.inicioIso.slice(0, 7);
    return {
      mes: chave, inicioIso: iv.inicioIso, faturamento: fat.get(chave) ?? 0, compras: compras.compras.get(chave) ?? 0,
      notas: compras.notas.get(chave) ?? 0, ciclo: ciclos.get(chave) ?? null,
    };
  });
}

export function historicoGeral(numeros: NumerosDoMes[], metas: MetaVigencia[]): HistoricoMes[] {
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
      alertaPercentual: meta?.alertaPercentual ?? null,
      status: meta ? classificarMeta(realizado, meta.alvoPercentual, meta.alertaPercentual) : "SEM_DADOS",
      notas: n.notas,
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

/** Faturamento por divisão até ontem, para o ritmo da projeção de cada divisão (mesmo motivo de ritmoDoFaturamento). */
async function ritmoDasDivisoes(iv: ReturnType<typeof intervaloDoMes>): Promise<{ porDivisao: Record<Divisao, number>; dias: number } | null> {
  const dias = iv.diasDecorridos - 1;
  if (dias <= 0) return null;
  const ontem = new Date(`${diaAnterior(iv.ateODia)}T23:59:59.999Z`);
  return { porDivisao: (await faturamentoDasDivisoes(iv.inicio, ontem)).porDivisao, dias };
}

async function numerosDasDivisoesDoMes(iv: ReturnType<typeof intervaloDoMes>, hoje: string): Promise<NumerosDasDivisoes & { pedidosTotal: number }> {
  const [indice, faturamento, compras, pedidos] = await Promise.all([
    carregarIndiceDeRegras(),
    faturamentoDasDivisoes(iv.inicio, iv.fim),
    comprasCmvPorProduto(iv.inicio, iv.fim),
    pedidosAbertosPorProduto(STATUS_PEDIDO_COMPROMETIDO, pedidoNaJanela(inicioDaJanelaDePedidos(hoje)), valorEmAbertoDoItem),
  ]);
  return { ...montarNumerosDasDivisoes(indice, faturamento, compras, pedidos), pedidosTotal: pedidos.reduce((a, p) => a + p.valor, 0) };
}

type EntradaLinha = {
  escopo: "GERAL" | "DIVISAO";
  divisao: Divisao | null;
  nome: string;
  faturamento: number;
  compras: number;
  abertos: number;
  ritmo: { faturamento: number; dias: number } | null;
  cmvReal?: number | null;
};

export async function montarPainel(ano: number, mes: number): Promise<Painel> {
  const hoje = hojeEmSaoPaulo();
  const iv = intervaloDoMes(ano, mes, hoje);
  const [linhasMeta, numeros, divisoes, detalhePedidos, ritmo, ritmoDiv] = await Promise.all([
    prisma.cmvMeta.findMany({ orderBy: [{ vigenciaInicio: "asc" }, { createdAt: "asc" }] }),
    numerosDosMeses(ano, mes, hoje),
    numerosDasDivisoesDoMes(iv, hoje),
    detalheDosPedidos(hoje),
    iv.mesCorrente ? ritmoDoFaturamento(iv) : Promise.resolve(null),
    iv.mesCorrente ? ritmoDasDivisoes(iv) : Promise.resolve(null),
  ]);
  const metas = linhasMeta.map(paraVigencia);
  // O mês pedido é o último do histórico: mesmos números, sem consultar de novo.
  const doMes = numeros[numeros.length - 1];
  const fat = doMes.faturamento;
  const ciclo = doMes.ciclo;

  // Só a linha geral tem CMV real (o ciclo é do restaurante todo); a divisão segue em compras ÷ faturamento DELA.
  const montar = ({ escopo, divisao, nome, faturamento, compras, abertos, ritmo: ritmoDaLinha, cmvReal = null }: EntradaLinha): LinhaPainel => {
    const meta = metaVigente(metas, escopo, divisao, iv.ateODia);
    const proxy = percentualDe(compras, faturamento);
    const base: BaseRealizado = cmvReal != null ? "CMV_REAL" : "COMPRAS";
    const realizado = cmvReal ?? proxy;
    return {
      escopo,
      divisao,
      nome,
      faturamento: arredondar(faturamento),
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
      projecao: meta && ritmoDaLinha && base === "COMPRAS"
        ? projetarMes({ comprasAteHoje: compras, pedidosAbertos: abertos, faturamentoAteHoje: ritmoDaLinha.faturamento, diasDecorridos: ritmoDaLinha.dias, diasNoMes: iv.diasNoMes, alvoPercentual: meta.alvoPercentual })
        : null,
    };
  };

  const linhas: LinhaPainel[] = [
    montar({ escopo: "GERAL", divisao: null, nome: "Geral", faturamento: fat, compras: doMes.compras, abertos: divisoes.pedidosTotal, ritmo, cmvReal: ciclo?.percentual ?? null }),
    // As cinco divisões aparecem sempre, mesmo zeradas: a loja é feita delas.
    ...DIVISOES.map((d) => montar({
      escopo: "DIVISAO", divisao: d, nome: NOME_DIVISAO[d],
      faturamento: divisoes.faturamento.porDivisao[d], compras: divisoes.compras[d], abertos: divisoes.pedidosAbertos[d],
      ritmo: ritmoDiv ? { faturamento: ritmoDiv.porDivisao[d], dias: ritmoDiv.dias } : null,
    })),
  ];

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
    divisoes: {
      comprasSemDivisao: divisoes.comprasSemDivisao,
      pedidosSemDivisao: divisoes.pedidosSemDivisao,
      produtosSemDivisao: divisoes.produtosSemDivisao,
      faturamentoNaoDividido: divisoes.faturamento.naoDividido,
      fatiaDelivery: divisoes.fatiaDelivery,
    },
  };
}

// ─── Período (vários meses) ────────────────────────────────────────────────────

/** Até 2 anos de uma vez: cobre "ano contra ano" e mantém as consultas leves. */
export const MAXIMO_DE_MESES_NO_PERIODO = 24;

export class PeriodoInvalidoError extends Error {}

export type Periodo = {
  de: string;
  ate: string;
  hoje: string;
  /** O mês corrente entra até hoje; os outros, inteiros. */
  incluiMesCorrente: boolean;
  meses: HistoricoMes[];
  consolidado: ConsolidadoDoPeriodo;
};

/** Meses do período, já conferido (ordem, futuro, tamanho); o erro sai com a mensagem para a tela. */
export function mesesDoPeriodo(de: string, ate: string, hoje: string): string[] {
  if (de > ate) throw new PeriodoInvalidoError("O mês inicial vem depois do final.");
  if (ate > hoje.slice(0, 7)) throw new PeriodoInvalidoError("O período não pode passar do mês atual.");
  const lista = mesesEntre(de, ate);
  if (lista.length > MAXIMO_DE_MESES_NO_PERIODO) throw new PeriodoInvalidoError(`Escolha até ${MAXIMO_DE_MESES_NO_PERIODO} meses.`);
  return lista;
}

/** Intervalo de cada mês (aaaa-mm); o mês corrente para em hoje. */
export const intervalosDosMeses = (meses: string[], hoje: string) => meses.map((m) => { const [a, n] = m.split("-").map(Number); return intervaloDoMes(a, n, hoje); });

/** Meta geral × realizado de cada mês do período (mesmas contas do histórico do painel) e o período somado. */
export async function montarPeriodo(de: string, ate: string): Promise<Periodo> {
  const hoje = hojeEmSaoPaulo();
  const lista = mesesDoPeriodo(de, ate, hoje);
  const [linhasMeta, numeros] = await Promise.all([
    prisma.cmvMeta.findMany({ orderBy: [{ vigenciaInicio: "asc" }, { createdAt: "asc" }] }),
    numerosDosIntervalos(intervalosDosMeses(lista, hoje)),
  ]);
  const meses = historicoGeral(numeros, linhasMeta.map(paraVigencia));
  const incluiMesCorrente = ate === hoje.slice(0, 7);
  return { de, ate, hoje, incluiMesCorrente, meses, consolidado: consolidarPeriodo(meses, incluiMesCorrente ? ate : undefined) };
}
