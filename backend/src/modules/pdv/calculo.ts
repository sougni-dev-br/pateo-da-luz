// Cálculos puros do PDV (sem banco). Regras aprovadas em 07/12/2026 (docs/PDV_FASE1_PLANO.md §4):
// taxa sobre os itens antes do desconto; desconto só sobre os itens; total = subtotal − desconto + acréscimo + taxa.
import { arredondar, dinheiro, maximo, minimo, percentualDe, ratear, somar, ZERO, type Dinheiro, type ValorDinheiro } from "../../shared/dinheiro.js";

export type DescontoInformado = { tipo: "PERCENTUAL" | "VALOR"; valor: ValorDinheiro } | null;

export type EntradaTotais = {
  valoresBrutos: ValorDinheiro[];
  taxaServicoPercentual: ValorDinheiro;
  taxaServicoRemovida: boolean;
  desconto: DescontoInformado;
  acrescimo: ValorDinheiro;
  /** Valor dos itens dados pela casa (já está em valoresBrutos). Entra no desconto; o desconto informado vale sobre o resto. */
  cortesia?: ValorDinheiro;
};

/** `desconto` é tudo o que sai dos itens, com a `cortesia` dentro. */
export type Totais = { subtotal: Dinheiro; taxaServico: Dinheiro; desconto: Dinheiro; cortesia: Dinheiro; acrescimo: Dinheiro; total: Dinheiro };

/** Valor de um item: quantidade × (preço + modificadores), arredondado uma vez. */
export function valorBrutoDoItem(quantidade: ValorDinheiro, precoUnitario: ValorDinheiro, modificadores: ValorDinheiro[] = []) {
  return arredondar(dinheiro(quantidade).times(somar(precoUnitario, ...modificadores)));
}

/** Desconto em R$ a partir do informado. Nunca passa do subtotal. */
export function descontoAplicado(subtotal: ValorDinheiro, desconto: DescontoInformado): Dinheiro {
  if (!desconto) return ZERO;
  const bruto = desconto.tipo === "PERCENTUAL" ? percentualDe(subtotal, desconto.valor) : arredondar(desconto.valor);
  return minimo(maximo(bruto, 0), subtotal);
}

export function calcularTotais(entrada: EntradaTotais): Totais {
  const subtotal = arredondar(somar(...entrada.valoresBrutos));
  const cortesia = arredondar(entrada.cortesia ?? 0);
  // Item de cortesia não paga serviço; o desconto não muda a base da taxa.
  const taxaServico = entrada.taxaServicoRemovida ? ZERO : percentualDe(subtotal.minus(cortesia), entrada.taxaServicoPercentual);
  const desconto = cortesia.plus(descontoAplicado(subtotal.minus(cortesia), entrada.desconto));
  const acrescimo = arredondar(entrada.acrescimo);
  const total = arredondar(subtotal.minus(desconto).plus(acrescimo).plus(taxaServico));
  return { subtotal, taxaServico, desconto, cortesia, acrescimo, total };
}

export type Rateio = { desconto: Dinheiro; acrescimo: Dinheiro; taxaServico: Dinheiro };

/**
 * Reparte desconto, acréscimo e taxa pelos itens na proporção do valor bruto. Cada soma bate com o total.
 * O item de cortesia leva o próprio valor de desconto e nada de taxa; o resto do desconto e a taxa ficam entre os outros.
 */
export function ratearPorItens(
  valoresBrutos: ValorDinheiro[], totais: Pick<Totais, "desconto" | "acrescimo" | "taxaServico"> & { cortesia?: ValorDinheiro }, cortesias: boolean[] = [],
): Rateio[] {
  const resto = dinheiro(totais.desconto).minus(totais.cortesia ?? 0);
  const pagos = valoresBrutos.map((v, i) => (cortesias[i] ? 0 : v));
  const entreOsPagos = ratear(resto, pagos);
  const descontos = valoresBrutos.map((v, i) => (cortesias[i] ? arredondar(v) : entreOsPagos[i]));
  const acrescimos = ratear(totais.acrescimo, valoresBrutos);
  const taxas = ratear(totais.taxaServico, pagos);
  return valoresBrutos.map((_v, i) => ({ desconto: descontos[i], acrescimo: acrescimos[i], taxaServico: taxas[i] }));
}

export type PagamentoParaConta = { forma: string; valor: ValorDinheiro };

export type SituacaoDoPagamento = { pago: Dinheiro; restante: Dinheiro; troco: Dinheiro; emDinheiro: Dinheiro };

export class PagamentoInvalido extends Error {}

/**
 * Só dinheiro gera troco. Se o que foi pago passa do total, a diferença é troco e não pode
 * ser maior que o que entrou em dinheiro (cartão ou Pix acima da conta é erro de digitação).
 */
export function situacaoDoPagamento(total: ValorDinheiro, pagamentos: PagamentoParaConta[]): SituacaoDoPagamento {
  const pago = arredondar(somar(...pagamentos.map((p) => p.valor)));
  const emDinheiro = arredondar(somar(...pagamentos.filter((p) => p.forma === "DINHEIRO").map((p) => p.valor)));
  const excesso = pago.minus(total);
  if (excesso.lte(0)) return { pago, restante: arredondar(excesso.negated()), troco: ZERO, emDinheiro };
  if (excesso.gt(emDinheiro)) {
    throw new PagamentoInvalido("O valor pago em cartão, Pix ou vale passa do total da conta. Só dinheiro gera troco.");
  }
  return { pago, restante: ZERO, troco: arredondar(excesso), emDinheiro };
}

export type ResumoDoTurno = {
  fundoTroco: ValorDinheiro;
  vendasPorForma: Partial<Record<string, ValorDinheiro>>;
  trocoTotal: ValorDinheiro;
  suprimentos: ValorDinheiro;
  sangrias: ValorDinheiro;
};

/** Esperado por forma. Dinheiro = fundo + vendas em dinheiro − troco + suprimento − sangria. */
export function esperadoDoTurno(resumo: ResumoDoTurno): Record<string, Dinheiro> {
  const esperado: Record<string, Dinheiro> = {};
  for (const [forma, valor] of Object.entries(resumo.vendasPorForma)) esperado[forma] = arredondar(valor ?? 0);
  esperado.DINHEIRO = arredondar(
    somar(resumo.fundoTroco, esperado.DINHEIRO ?? 0, resumo.suprimentos).minus(resumo.trocoTotal).minus(resumo.sangrias),
  );
  return esperado;
}
