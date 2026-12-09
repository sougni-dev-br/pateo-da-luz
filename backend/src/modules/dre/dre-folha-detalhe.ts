// Detalhamento da folha dentro de uma linha (categoria) do DRE.
//
// A linha de Pessoal no DRE é a soma dos itens da folha da categoria MENOS a gorjeta repassada que está
// dentro de salário/rescisão (ver dre-gorjeta.ts). Cada item vira uma linha do detalhe com o valor já
// líquido dessa gorjeta, então a soma das linhas é EXATAMENTE o valor da categoria no DRE. A gorjeta
// abatida vai junto, só para a tela explicar de onde saiu a diferença para o valor lançado na folha.

import { gorjetaNoItemDaFolha } from "./dre-gorjeta.js";

export type ItemFolhaDetalhe = {
  id: string;
  nome: string;
  type: string;
  periodLabel: string;
  amount: number;
  details: unknown;
  status: string;
  dueDate: Date | string | null;
  paymentDate: Date | string | null;
};

export type LinhaFolhaDetalhe = {
  id: string;
  nome: string;
  tipo: string;
  periodo: string;
  valorLancado: number;
  gorjetaAbatida: number;
  valorNoDre: number;
  status: string;
  dueDate: Date | string | null;
  paymentDate: Date | string | null;
};

const arredonda2 = (n: number) => Math.round(n * 100) / 100;

export function montarDetalheFolha(itens: ItemFolhaDetalhe[]): LinhaFolhaDetalhe[] {
  return itens
    .map((item) => {
      const gorjetaAbatida = gorjetaNoItemDaFolha({ type: item.type, amount: item.amount, details: item.details });
      return {
        id: item.id,
        nome: item.nome,
        tipo: item.type,
        periodo: item.periodLabel,
        valorLancado: arredonda2(item.amount),
        gorjetaAbatida,
        valorNoDre: arredonda2(item.amount - gorjetaAbatida),
        status: item.status,
        dueDate: item.dueDate,
        paymentDate: item.paymentDate,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.tipo.localeCompare(b.tipo));
}
