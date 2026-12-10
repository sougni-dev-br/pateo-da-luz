import type { Decimo13Linha, Decimo13LinhaClt } from "../../api/client";

export type Parcela13 = 1 | 2;

export type ParcelaDaLinha = {
  /** O que a parcela vale: o lançado (ou, sem lançamento, o devido pelo cálculo de hoje). */
  valor: number;
  vencimento: string | null;
  /**
   * SEM_CALCULO: sem 13º calculado (o motivo vai na linha). EXCLUIDA: foi excluída à mão e o gerador não a recria.
   */
  situacao: "PAGA" | "LANCADA" | "A_LANCAR" | "EXCLUIDA" | "SEM_CALCULO" | "AGUARDANDO_EXTRATO" | "AGUARDANDO_1A" | "SOMADA" | "CONFERIR";
  /** Lançada e não paga, mas o cálculo de hoje deu outro valor: gerar de novo atualiza para este. */
  atualizarPara: number | null;
  /** O botão de gerar mexe nesta pessoa (cria ou atualiza). */
  gerar: boolean;
  /** A 1ª parcela ainda vai ser SOMADA a um título do extrato já existente (não é título novo). */
  somaNoTitulo?: boolean;
};

export function parcelaDaLinha(l: Decimo13Linha, n: Parcela13): ParcelaDaLinha {
  const c = l.calculo;
  if (!c) return { valor: 0, vencimento: null, situacao: "SEM_CALCULO", atualizarPara: null, gerar: false };
  const p = n === 1 ? l.p1 : l.p2;
  // Diferença do combinado já dentro do título do extrato: o valor já está na linha CLT, não entra de novo nos totais.
  const vencimento = n === 1 ? c.vencimento1 : c.vencimento2;
  if (p.conferir) return { valor: p.devido ?? 0, vencimento, situacao: "CONFERIR", atualizarPara: null, gerar: false };
  // 2ª da diferença do combinado com a 1ª ainda sem título do extrato: o backend não gera até o extrato chegar.
  // (também com a 1ª para conferir ou por lançar/atualizar: a 2ª é o acerto do que a 1ª carrega no título)
  if (n === 2 && (l.origem === "COMBINADO" || l.somaNoExtrato)) {
    // O extrato ainda não chegou (ou o título pago está para conferir): a 2ª espera o extrato.
    if (l.p1.aguardaExtrato || l.p1.conferir) return { valor: p.devido ?? 0, vencimento, situacao: "AGUARDANDO_EXTRATO", atualizarPara: null, gerar: false };
    // O extrato já está no Contas a Pagar: falta lançar a 1ª, que se soma a ele, antes da 2ª.
    if (l.viaExtrato && l.p1.gerar) return { valor: p.devido ?? 0, vencimento, situacao: "AGUARDANDO_1A", atualizarPara: null, gerar: false };
  }
  // Diferença do combinado já dentro do título do extrato: o valor já está na linha CLT, não entra de novo nos totais.
  // Somada com o cálculo mudado: o título carrega o valor antigo e gerar o atualiza (só a diferença de valor é nova).
  if (p.somadaAoExtrato) {
    const antes = p.lancado ?? p.devido ?? 0;
    const mudou = p.gerar && p.devido != null && Math.abs(p.devido - antes) >= 0.01;
    return { valor: antes, vencimento, situacao: "SOMADA", atualizarPara: mudou ? p.devido : null, gerar: mudou };
  }
  const lancado = p.lancado != null;
  const mudou = lancado && !p.paga && p.devido != null && Math.abs((p.lancado ?? 0) - p.devido) >= 0.01;
  const viaDaParcela = n === 1 ? l.viaExtrato : l.viaExtrato2;
  const somaNoTitulo = Boolean(l.somaNoExtrato && viaDaParcela && p.gerar && !p.existe && !lancado);
  return {
    somaNoTitulo,
    valor: p.lancado ?? p.devido ?? 0,
    vencimento: n === 1 ? c.vencimento1 : c.vencimento2,
    situacao: p.paga ? "PAGA" : lancado ? "LANCADA" : p.existe ? "EXCLUIDA" : p.aguardaExtrato ? "AGUARDANDO_EXTRATO" : "A_LANCAR",
    atualizarPara: mudou ? p.devido : null,
    gerar: p.gerar,
  };
}

export type ResumoParcela = {
  /** Pessoas com 13º calculado e valor na parcela. */
  pessoas: number; semCalculo: number;
  /** A criar (ainda sem título) e a atualizar (título em aberto com outro valor). */
  novas: number; atualizar: number;
  /** Quantas vão SOMADAS a um título do extrato já existente (não criam título novo). */
  somar: number;
  lancadas: number; excluidas: number;
  totalNovas: number; totalLancado: number;
};

// Parcela de valor zero não vira título (o gerador a ignora): não entra na conta.
export function resumirParcela(parcelas: ParcelaDaLinha[]): ResumoParcela {
  const r: ResumoParcela = { pessoas: 0, semCalculo: 0, novas: 0, atualizar: 0, somar: 0, lancadas: 0, excluidas: 0, totalNovas: 0, totalLancado: 0 };
  for (const p of parcelas) {
    if (p.situacao === "SEM_CALCULO") { r.semCalculo += 1; continue; }
    if (p.situacao === "EXCLUIDA") { r.excluidas += 1; continue; }
    if (p.valor <= 0) continue;
    if (p.situacao === "AGUARDANDO_EXTRATO" || p.situacao === "AGUARDANDO_1A" || p.situacao === "CONFERIR") continue;
    if (p.situacao === "SOMADA") {
      // Já está dentro do título do extrato (linha CLT): só entra a diferença de valor, se o cálculo mudou.
      if (p.gerar && p.atualizarPara != null) { r.atualizar += 1; r.totalNovas += p.atualizarPara - p.valor; }
      continue;
    }
    r.pessoas += 1;
    if (p.situacao === "A_LANCAR") {
      if (p.gerar) { if (p.somaNoTitulo) r.somar += 1; else r.novas += 1; r.totalNovas += p.valor; }
      continue;
    }
    r.lancadas += 1;
    r.totalLancado += p.valor;
    if (p.gerar && p.atualizarPara != null) r.atualizar += 1;
  }
  return r;
}

export function descreverParcela(n: Parcela13, vencimentoBr: string | null): string {
  const quando = vencimentoBr ? `Vence em ${vencimentoBr}` : n === 1 ? "Vence até 30/11" : "Vence até 20/12";
  return n === 1
    ? `${quando} · metade do 13º proporcional (avos), com a média das variáveis dos meses já apurados.`
    : `${quando} · o 13º completo menos o que a 1ª parcela pagou (acerto).`;
}

export type ParcelaClt = { valor: number; situacao: "PAGA" | "LANCADA" | "AGUARDANDO_EXTRATO" };

/** CLT: o valor vem do extrato; sem lançamento, a pessoa aguarda o extrato da contabilidade. */
export function parcelaClt(l: Decimo13LinhaClt, n: Parcela13): ParcelaClt {
  const p = n === 1 ? l.parcela1 : l.parcela2;
  if (!p) return { valor: 0, situacao: "AGUARDANDO_EXTRATO" };
  return { valor: p.valor, situacao: p.pago ? "PAGA" : "LANCADA" };
}

export type ResumoClt = { pessoas: number; aguardando: number; total: number };
export function resumirClt(parcelas: ParcelaClt[]): ResumoClt {
  const r: ResumoClt = { pessoas: parcelas.length, aguardando: 0, total: 0 };
  for (const p of parcelas) {
    if (p.situacao === "AGUARDANDO_EXTRATO") r.aguardando += 1;
    else r.total += p.valor;
  }
  return r;
}
