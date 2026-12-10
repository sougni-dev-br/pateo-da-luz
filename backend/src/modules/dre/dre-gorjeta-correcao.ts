// Planeja a correção dos itens de folha que trazem gorjeta dentro de `amount` mas não a
// registram em `details` (por isso o DRE ainda a conta duas vezes, ver dre-gorjeta.ts).
//
// Só corrige com prova no próprio banco:
//  - rescisão: o TRCT guardado na apuração (`TipParticipant.rescisaoRecibo.gorjeta`) diz quanto da
//    gorjeta foi pago dentro do líquido;
//  - salário da lista de pagamento: a observação do lançamento diz o valor ("... pagamento de gorjeta
//    R$ 599,26"). Sem observação, não se supõe nada.
// Quem não tem prova fica na lista de ignorados, com o motivo.

import { gorjetaNoItemDaFolha } from "./dre-gorjeta.js";

export type ItemParaCorrigir = {
  id: string;
  type: string;
  amount: number;
  details: unknown;
  notes: string | null;
  // Gorjeta paga na rescisão, lida do TRCT (TipParticipant.rescisaoRecibo.gorjeta).
  reciboGorjeta: number | null;
};

export type ChaveDeGorjeta = "gorjeta" | "gorjetaLiquida";

export type CorrecaoPlanejada = {
  id: string;
  chave: ChaveDeGorjeta;
  valor: number;
  origem: "RECIBO_TRCT" | "OBSERVACAO_DO_LANCAMENTO";
};

export type ItemIgnorado = { id: string; motivo: string };

const arredonda2 = (n: number) => Math.round(n * 100) / 100;

// "R$ 599,26" ou "R$ 1.599,26" → número. Só aceita centavos explícitos, para não ler "R$ 5" de "R$ 5,00".
const VALOR_DE_GORJETA = /gorjeta\s*R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/gi;

export function gorjetaDaObservacao(texto: string | null): number | null {
  if (!texto) return null;
  const valores = [...texto.matchAll(VALOR_DE_GORJETA)].map((m) => Number(m[1].replace(/\./g, "").replace(",", ".")));
  // Dois valores na mesma observação: ambíguo, não escolhe.
  return valores.length === 1 && Number.isFinite(valores[0]) && valores[0] > 0 ? arredonda2(valores[0]) : null;
}

function detalhesDe(item: ItemParaCorrigir): Record<string, unknown> {
  const d = item.details;
  return d != null && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
}

export function planejarCorrecoesGorjeta(itens: readonly ItemParaCorrigir[]): {
  correcoes: CorrecaoPlanejada[];
  ignorados: ItemIgnorado[];
} {
  const correcoes: CorrecaoPlanejada[] = [];
  const ignorados: ItemIgnorado[] = [];

  for (const item of itens) {
    if (item.type !== "SALARIO" && item.type !== "RESCISAO") {
      ignorados.push({ id: item.id, motivo: "tipo sem gorjeta na folha" });
      continue;
    }
    if (gorjetaNoItemDaFolha({ type: item.type, amount: item.amount, details: item.details }) > 0) {
      ignorados.push({ id: item.id, motivo: "já traz a gorjeta no detalhe" });
      continue;
    }
    const detalhes = detalhesDe(item);
    // Chave de combinado existente (mesmo 0) decide sozinha: não se mexe.
    if ("gorjetaIntegral" in detalhes) {
      ignorados.push({ id: item.id, motivo: "salário combinado: a gorjeta é a de `gorjetaIntegral`" });
      continue;
    }

    const prova =
      item.type === "RESCISAO"
        ? ({ chave: "gorjeta", valor: item.reciboGorjeta, origem: "RECIBO_TRCT" } as const)
        : ({ chave: "gorjetaLiquida", valor: gorjetaDaObservacao(item.notes), origem: "OBSERVACAO_DO_LANCAMENTO" } as const);

    if (prova.valor == null || !(prova.valor > 0)) {
      ignorados.push({ id: item.id, motivo: "sem prova de gorjeta dentro do valor pago" });
      continue;
    }
    const valor = arredonda2(prova.valor);
    if (valor > item.amount) {
      ignorados.push({ id: item.id, motivo: `a gorjeta (${valor}) é maior que o valor do item (${item.amount}): conferir à mão` });
      continue;
    }
    correcoes.push({ id: item.id, chave: prova.chave, valor, origem: prova.origem });
  }
  return { correcoes, ignorados };
}

// O que vai para `details`: só a chave nova, o resto do JSON fica como está.
export function detalhesCorrigidos(details: unknown, correcao: CorrecaoPlanejada): Record<string, unknown> {
  const base = details != null && typeof details === "object" && !Array.isArray(details) ? (details as Record<string, unknown>) : {};
  return { ...base, [correcao.chave]: correcao.valor };
}
