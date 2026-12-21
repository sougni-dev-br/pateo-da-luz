// Salário de quem tem salário combinado: o que vai ao Contas a Pagar (e à folha de
// líquidos) é o valor INTEGRAL do recebimento, não só o líquido do extrato.
// Regra do dono: (combinado + gorjeta calculada na íntegra, pelos pontos — não a gorjeta informada à
// contabilidade pelo teto do IR) MENOS todos os descontos declarados na folha da contabilidade (adiantamento,
// INSS, IR…). O que passa do holerite (o complemento) é inteiro do funcionário, sem imposto. Só regra, sem banco.

import { combinadoProporcional } from "./ferias-combinado.js";

const round2 = (v: number) => Math.round(v * 100) / 100;
const reais = (v: number) => `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// descontos: INSS, IR etc. declarados na folha (sem o adiantamento, que tem o seu próprio campo).
export function valorIntegralCombinado(a: { combinado: number; adiantamento: number; gorjeta: number; descontos?: number }): number {
  return round2(a.combinado - a.adiantamento + a.gorjeta - (a.descontos ?? 0));
}

// Descontos da folha que não são o adiantamento (INSS, IR, seguro…): total de descontos do extrato − adiantamento.
// null = a folha não trouxe o total de descontos (extrato lido antes desta regra): não dá para descontar o imposto.
export function descontosDaFolha(descontosTotais: number | null | undefined, adiantamento: number | null | undefined): number | null {
  if (descontosTotais == null || !Number.isFinite(descontosTotais)) return null;
  return Math.max(0, round2(descontosTotais - (adiantamento ?? 0)));
}

// Gorjeta da pessoa na apuração da competência. pagoNaRescisao: a gorjeta já foi paga no
// termo de rescisão (não soma de novo no salário).
export type GorjetaDaApuracao = { noPeriodo: boolean; gorjetaLiquida: number; pagoNaRescisao?: boolean };

// A gorjeta de uma pessoa a partir do mapa da competência. Sem apuração (mapa null) =
// pendente (null). Apuração existe e a pessoa não está nela (em teste, fora do período) =
// gorjeta zero, como na folha de líquidos — não fica pendente para sempre.
export function gorjetaDaPessoa(mapa: Map<string, GorjetaDaApuracao> | null | undefined, employeeId: string): GorjetaDaApuracao | null {
  if (mapa == null) return null;
  return mapa.get(employeeId) ?? { noPeriodo: false, gorjetaLiquida: 0 };
}

export type DetalhesSalario = {
  liquidoExtrato: number;
  combinado?: number;
  adiantamento?: number | null;
  gorjetaIntegral?: number;
  complemento?: number;
  composicao?: string;
  // INSS, IR e outros descontos da folha da contabilidade (sem o adiantamento), que saem do valor do funcionário.
  descontosFolha?: number;
  // Os descontos da folha não foram lidos: mantido o líquido do extrato até reimportar.
  pendenteDescontos?: true;
  // Férias no mês: `combinado` passa a ser o proporcional e `combinadoCheio` guarda o valor integral.
  combinadoCheio?: number;
  diasDeFerias?: number;
  origemValor?: "SALARIO_COMBINADO";
  pendenteGorjeta?: true;
};

export type SalarioDaFolha = { valor: number; detalhes: DetalhesSalario; pendenteGorjeta: boolean; aviso: string | null };

// ferias: dias do mês da competência em que a pessoa esteve de férias (lançamento da Folha ou marca da Escala).
// Os dias de gozo são pagos pelo título FERIAS; por isso saem do combinado do mês (mês comercial de 30 dias).
export function salarioDaFolha(e: {
  liquidoExtrato: number; adiantamento: number | null; combinado: number | null; gorjeta: GorjetaDaApuracao | null | undefined;
  ferias?: { dias: number; diasNoMes: number } | null;
  // INSS/IR… da folha (sem o adiantamento). null/omitido = não lido.
  descontosFolha?: number | null;
}): SalarioDaFolha {
  const liquidoExtrato = round2(e.liquidoExtrato);
  if (e.combinado == null) return { valor: liquidoExtrato, detalhes: { liquidoExtrato }, pendenteGorjeta: false, aviso: null };
  const prop = e.ferias ? combinadoProporcional({ combinado: e.combinado, diasDeFerias: e.ferias.dias, diasNoMes: e.ferias.diasNoMes }) : null;
  const marcaFerias = prop?.proporcional ? { combinadoCheio: e.combinado, diasDeFerias: prop.diasDeFerias } : {};
  const combinado = prop?.proporcional ? prop.valor : e.combinado;
  if (!e.gorjeta) {
    return {
      valor: liquidoExtrato,
      detalhes: { liquidoExtrato, combinado, ...marcaFerias, adiantamento: e.adiantamento, pendenteGorjeta: true },
      pendenteGorjeta: true, aviso: null,
    };
  }
  // Sem os descontos da folha não há como saber o que o funcionário recebe: não paga a mais, mantém o líquido do extrato.
  if (e.descontosFolha == null) {
    return {
      valor: liquidoExtrato,
      detalhes: { liquidoExtrato, combinado, ...marcaFerias, adiantamento: e.adiantamento, pendenteDescontos: true },
      pendenteGorjeta: false,
      aviso: "descontos da folha (INSS/IR) não lidos no extrato: mantido o líquido do extrato; reimporte o extrato",
    };
  }
  const adiantamento = e.adiantamento ?? 0;
  const descontos = round2(e.descontosFolha);
  const gorjetaIntegral = e.gorjeta.noPeriodo && !e.gorjeta.pagoNaRescisao ? round2(e.gorjeta.gorjetaLiquida) : 0;
  const calculado = valorIntegralCombinado({ combinado, adiantamento, gorjeta: gorjetaIntegral, descontos });
  // O funcionário nunca recebe menos que o líquido que o próprio holerite já lhe garante.
  const valor = Math.max(calculado, liquidoExtrato);
  const textoCombinado = prop?.proporcional
    ? `combinado proporcional ${reais(combinado)} (${reais(e.combinado)} − ${prop.diasDeFerias} dia(s) de férias, pagos no título de férias)`
    : reais(combinado);
  const complemento = round2(valor - liquidoExtrato);
  return {
    valor,
    detalhes: {
      liquidoExtrato, combinado, ...marcaFerias, adiantamento, gorjetaIntegral, complemento, origemValor: "SALARIO_COMBINADO",
      descontosFolha: descontos,
      composicao: `(${textoCombinado} − adiantamento ${reais(adiantamento)}) + gorjeta ${reais(gorjetaIntegral)} − descontos da folha (INSS/IR) ${reais(descontos)} = ${reais(valor)} `
        + `(líquido do extrato ${reais(liquidoExtrato)} + diferença do salário combinado ${reais(complemento)})`,
    },
    pendenteGorjeta: false,
    aviso: [
      e.adiantamento == null ? "adiantamento não lido no extrato: considerado zero" : null,
      calculado < liquidoExtrato ? "o valor calculado ficou menor que o líquido do extrato: mantido o líquido do extrato" : null,
    ].filter(Boolean).join("; ") || null,
  };
}

// Chaves que só existem por causa do salário combinado: saem antes de gravar o cálculo novo
// (o combinado pode ter sido tirado; o pendente pode ter virado calculado).
const CHAVES_DO_COMBINADO = ["descontosFolha", "pendenteDescontos", "combinado", "combinadoCheio", "diasDeFerias", "gorjetaIntegral", "complemento", "composicao", "origemValor", "pendenteGorjeta"];

export function mesclarDetalhes(antigos: unknown, novos: DetalhesSalario): Record<string, unknown> {
  const base = antigos && typeof antigos === "object" && !Array.isArray(antigos) ? (antigos as Record<string, unknown>) : {};
  const limpos = Object.fromEntries(Object.entries(base).filter(([k]) => !CHAVES_DO_COMBINADO.includes(k)));
  return { ...limpos, ...novos };
}

export type ComposicaoSalario = {
  tipo: "SALARIO_COMBINADO" | "PENDENTE_GORJETA" | "DECIMO_SOMADO" | "FERIAS_SOMADO";
  // 13º somado ao título do extrato: o que foi somado ao líquido (diferença do combinado, ou 13º do período sem registro).
  descricao?: string | null;
  liquidoExtrato: number;
  complemento: number;
  total: number;
  combinado: number | null;
  adiantamento: number | null;
  gorjetaIntegral: number | null;
  // INSS/IR… da folha que saíram do valor (salário combinado) ou do recibo (férias).
  descontos?: number | null;
  // Férias somadas: a fórmula (com a média e a origem dos meses) e os meses fora da média.
  formula?: string | null;
  mesesContados?: number | null;
  mesesAusentes?: string[] | null;
};

const numOuNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// O que o detalhe do Contas a Pagar mostra (só para quem pode ver salários).
export function composicaoParaTela(details: unknown, valor: number): ComposicaoSalario | null {
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  const liquidoExtrato = numOuNull(d.liquidoExtrato);
  if (liquidoExtrato == null) return null;
  if (d.origemValor === "DECIMO_COMBINADO") {
    const complemento = numOuNull(d.complemento) ?? round2(valor - liquidoExtrato);
    const descricao = typeof d.complementoDescricao === "string" ? d.complementoDescricao : "diferença do salário combinado";
    return { tipo: "DECIMO_SOMADO", liquidoExtrato, complemento, total: valor, combinado: null, adiantamento: null, gorjetaIntegral: null, descricao };
  }
  if (d.origemValor === "FERIAS_COMBINADO") {
    const fc = d.feriasCombinado && typeof d.feriasCombinado === "object" ? (d.feriasCombinado as Record<string, unknown>) : {};
    const descricao = typeof d.complementoDescricao === "string" ? d.complementoDescricao : "diferença do salário combinado e da gorjeta integral";
    return {
      tipo: "FERIAS_SOMADO", liquidoExtrato, complemento: numOuNull(d.complemento) ?? round2(valor - liquidoExtrato), total: valor,
      combinado: numOuNull(fc.combinado), adiantamento: null, gorjetaIntegral: numOuNull(fc.mediaGorjeta), descontos: numOuNull(fc.descontosRecibo), descricao,
      formula: typeof fc.formula === "string" ? fc.formula : null, mesesContados: numOuNull(fc.mesesContados),
      mesesAusentes: Array.isArray(fc.mesesAusentes) ? (fc.mesesAusentes as unknown[]).filter((x): x is string => typeof x === "string") : null,
    };
  }
  const comuns = { liquidoExtrato, combinado: numOuNull(d.combinado), adiantamento: numOuNull(d.adiantamento), gorjetaIntegral: numOuNull(d.gorjetaIntegral), descontos: numOuNull(d.descontosFolha) };
  if (d.origemValor === "SALARIO_COMBINADO") {
    return { tipo: "SALARIO_COMBINADO", ...comuns, complemento: numOuNull(d.complemento) ?? round2(valor - liquidoExtrato), total: valor };
  }
  if (d.pendenteGorjeta === true) {
    return { tipo: "PENDENTE_GORJETA", ...comuns, adiantamento: null, gorjetaIntegral: null, complemento: 0, total: valor };
  }
  return null;
}
