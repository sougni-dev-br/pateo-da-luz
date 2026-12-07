// Consumo da mesa: o rascunho da tela, o que falta preencher, os totais e o que vai ao servidor.
import type { ConsumoDaMesa, ConsumoParaSalvar, PratoEncontrado } from "../../api/reservations";
import { maskMoney, moneyToMasked, numeroBr } from "../../utils/format";

export type LinhaDeItem = { chave: string; dishId: string | null; descricao: string; quantidade: string; preco: string };
export type LinhaDePagamento = { chave: string; formaId: string; rotulo: string; valor: string };
export type Rascunho = { itens: LinhaDeItem[]; pagamentos: LinhaDePagamento[]; pdv: string };
export type Totais = Pick<ConsumoDaMesa, "total" | "deposit" | "paidTotal" | "difference" | "perPerson">;

const CASAS_DA_QUANTIDADE = 3;

let sequencia = 0;
const novaChave = () => `l${(sequencia += 1)}`;

export function rascunhoDoConsumo(c: ConsumoDaMesa): Rascunho {
  return {
    itens: c.items.map((i) => ({
      chave: novaChave(), dishId: i.dishId, descricao: i.description,
      quantidade: String(i.quantity).replace(".", ","), preco: moneyToMasked(i.unitPrice),
    })),
    pagamentos: c.payments.map((p) => ({
      chave: novaChave(), formaId: p.paymentMethodId ?? "", rotulo: p.methodLabel, valor: moneyToMasked(p.amount),
    })),
    pdv: c.pdvSaleRef ?? "",
  };
}

export const itemDoPrato = (prato: PratoEncontrado): LinhaDeItem => ({
  chave: novaChave(), dishId: prato.id, descricao: prato.name, quantidade: "1", preco: moneyToMasked(prato.price),
});

export const itemAvulso = (): LinhaDeItem => ({ chave: novaChave(), dishId: null, descricao: "", quantidade: "1", preco: "" });

export const pagamentoNovo = (falta: number): LinhaDePagamento => ({
  chave: novaChave(), formaId: "", rotulo: "", valor: falta > 0 ? moneyToMasked(falta) : "",
});

export const precoDigitado = maskMoney;

/** Aceita vírgula ou ponto como separador; com os dois, o ponto é de milhar. */
export function quantidadeDigitada(bruto: string) {
  const comVirgula = bruto.includes(",") ? bruto.replace(/\./g, "") : bruto.replace(".", ",");
  const limpo = comVirgula.replace(/[^\d,]/g, "");
  const [inteiros, ...resto] = limpo.split(",");
  if (!limpo.includes(",")) return inteiros;
  return `${inteiros || "0"},${resto.join("").slice(0, CASAS_DA_QUANTIDADE)}`;
}

const centavos = (valor: string | number) => Math.round(numeroBr(valor) * 100);
const MILESIMOS = 1000;

/** Em centavos inteiros, com o mesmo arredondamento do servidor. */
const subtotalEmCentavos = (i: LinhaDeItem) => Math.round((Math.round(numeroBr(i.quantidade) * MILESIMOS) * centavos(i.preco)) / MILESIMOS);

export const subtotalDaLinha = (i: LinhaDeItem) => subtotalEmCentavos(i) / 100;

/** Sinal nulo é sinal oculto: sem ele não há como dizer o que falta receber. */
export function totaisDoRascunho(r: Rascunho, sinal: number | null, pessoas: number | null): Totais {
  const total = r.itens.reduce((soma, i) => soma + subtotalEmCentavos(i), 0);
  const pago = r.pagamentos.reduce((soma, p) => soma + centavos(p.valor), 0);
  return {
    total: total / 100,
    deposit: sinal,
    paidTotal: pago / 100,
    difference: sinal === null ? null : (total - centavos(sinal) - pago) / 100,
    perPerson: r.itens.length && pessoas ? Math.round(total / pessoas) / 100 : null,
  };
}

export function oQueFaltaNoConsumo({ itens, pagamentos }: Rascunho): string | null {
  for (const [n, i] of itens.entries()) {
    if (!i.dishId && !i.descricao.trim()) return `Item ${n + 1}: informe a descrição.`;
    if (numeroBr(i.quantidade) <= 0) return `Item ${n + 1}: informe a quantidade.`;
    if (!i.preco) return `Item ${n + 1}: informe o preço (0,00 se for cortesia).`;
  }
  for (const [n, p] of pagamentos.entries()) {
    if (!p.formaId && !p.rotulo) return `Pagamento ${n + 1}: escolha a forma.`;
    if (numeroBr(p.valor) <= 0) return `Pagamento ${n + 1}: informe o valor.`;
  }
  return null;
}

export function consumoParaEnvio({ itens, pagamentos, pdv }: Rascunho, updatedAt: string): ConsumoParaSalvar {
  return {
    updatedAt,
    pdvSaleRef: pdv.trim() || null,
    items: itens.map((i) => ({
      dishId: i.dishId, description: i.descricao.trim() || null, quantity: numeroBr(i.quantidade), unitPrice: numeroBr(i.preco),
    })),
    payments: pagamentos.map((p) => ({
      paymentMethodId: p.formaId || null, methodLabel: p.formaId ? null : p.rotulo, amount: numeroBr(p.valor),
    })),
  };
}
