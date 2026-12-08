// Grupo de pagamento da NFC-e (pag/detPag) a partir dos pagamentos do PDV.
// Regra que fecha a nota: soma dos vPag − vTroco = vNF (D-F2-5, plano §7.2).
import { arredondar, minimo, ratear, somar, ZERO, type Dinheiro, type ValorDinheiro } from "../../../shared/dinheiro.js";
import type { FormaFiscal, PagamentoFiscal } from "./tipos.js";

/**
 * Códigos de tPag conferidos em 07/12/2026 contra a "Tabela de meios de pagamento" do Portal Nacional da NF-e
 * (publicada em 06/03/2026). O Pix do PDV é lançado sem integração: 20 (estático); 17 é o dinâmico.
 */
export const CODIGO_TPAG: Record<FormaFiscal, string> = {
  DINHEIRO: "01",
  CREDITO: "03",
  DEBITO: "04",
  VALE_ALIMENTACAO: "10",
  VALE_REFEICAO: "11",
  PIX: "20",
  OUTRO: "99",
};

/** Sem pagamento: só quando a nota é de valor zero. */
const TPAG_SEM_PAGAMENTO = "90";

export class PagamentosNaoFecham extends Error {}

export type DetalheDePagamento = {
  tPag: string;
  xPag: string | null;
  vPag: Dinheiro;
  cartao: { cnpj: string | null; tBand: string | null; cAut: string | null } | null;
};

export type PagamentoDaNota = { detalhes: DetalheDePagamento[]; troco: Dinheiro };

/**
 * Tira a taxa de serviço que ficou fora da nota: primeiro do dinheiro (na ordem), depois dos demais
 * na proporção dos valores. Devolve os valores que vão para a nota, na mesma ordem.
 */
export function cortarTaxaDosPagamentos(pagamentos: PagamentoFiscal[], taxa: ValorDinheiro): Dinheiro[] {
  const valores = pagamentos.map((p) => arredondar(p.valor));
  let falta = arredondar(taxa);
  if (falta.isNegative()) throw new PagamentosNaoFecham("Taxa de serviço negativa.");
  if (falta.greaterThan(somar(...valores))) throw new PagamentosNaoFecham("A taxa de serviço passa do total pago.");
  const resultado = [...valores];
  pagamentos.forEach((p, i) => {
    if (p.forma !== "DINHEIRO" || falta.isZero()) return;
    const tirar = minimo(resultado[i], falta);
    resultado[i] = resultado[i].minus(tirar);
    falta = falta.minus(tirar);
  });
  if (falta.isZero()) return resultado;
  const outros = pagamentos.map((p, i) => ({ i, dinheiro: p.forma === "DINHEIRO" })).filter((x) => !x.dinheiro);
  const cortes = ratear(falta, outros.map((x) => resultado[x.i]));
  outros.forEach((x, k) => { resultado[x.i] = resultado[x.i].minus(cortes[k]); });
  return resultado;
}

const soDigitos = (v: string | null | undefined) => (v ? v.replace(/\D/g, "") : "");

export function montarPagamentos(pagamentos: PagamentoFiscal[], valorNota: ValorDinheiro, troco: ValorDinheiro, taxaForaDaNota: ValorDinheiro): PagamentoDaNota {
  const vNF = arredondar(valorNota);
  const vTroco = arredondar(troco);
  if (vTroco.isNegative()) throw new PagamentosNaoFecham("Troco negativo.");
  for (const p of pagamentos) if (arredondar(p.valor).isNegative()) throw new PagamentosNaoFecham("Pagamento negativo.");

  const valores = cortarTaxaDosPagamentos(pagamentos, taxaForaDaNota);
  // O troco vai no primeiro dinheiro entregue, mesmo que o corte da taxa o tenha zerado
  // (ex.: cliente paga a conta no cartão e os 10% com uma nota de R$ 20).
  const indiceDoTroco = pagamentos.findIndex((p) => p.forma === "DINHEIRO" && arredondar(p.valor).greaterThan(0));
  if (vTroco.greaterThan(0) && indiceDoTroco < 0) throw new PagamentosNaoFecham("Há troco, mas nenhum pagamento em dinheiro.");

  const detalhes: DetalheDePagamento[] = [];
  pagamentos.forEach((p, i) => {
    const vPag = i === indiceDoTroco ? valores[i].plus(vTroco) : valores[i];
    if (vPag.isZero()) return;
    const comCartao = p.forma === "CREDITO" || p.forma === "DEBITO";
    detalhes.push({
      tPag: CODIGO_TPAG[p.forma],
      xPag: p.forma === "OUTRO" ? (p.descricaoOutro?.trim() || "Outro") : null,
      vPag,
      cartao: comCartao
        ? { cnpj: soDigitos(p.cnpjCredenciadora) || null, tBand: p.bandeiraCodigo || null, cAut: p.autorizacao?.trim() || null }
        : null,
    });
  });

  if (detalhes.length === 0) {
    if (!vNF.isZero()) throw new PagamentosNaoFecham("Nota com valor e sem pagamento.");
    return { detalhes: [{ tPag: TPAG_SEM_PAGAMENTO, xPag: null, vPag: ZERO, cartao: null }], troco: ZERO };
  }

  const pago = somar(...detalhes.map((d) => d.vPag)).minus(vTroco);
  if (!pago.equals(vNF)) {
    throw new PagamentosNaoFecham(`Pagamentos (R$ ${pago.toFixed(2)}) não batem com o valor da nota (R$ ${vNF.toFixed(2)}).`);
  }
  return { detalhes, troco: vTroco };
}
