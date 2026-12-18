// Trocar a unidade de rendimento de uma ficha de produção que já é ingrediente de outras fichas (1 UN → 9,1 KG).
//
// A receita é a mesma, dita de outro jeito: 1 UN antiga vale `fator` unidades novas (fator = quantidade nova ÷ antiga). As
// quantidades que os pratos pedem da ficha acompanham (0,0142 UN → 0,1292 KG) e o custo de cada prato não muda.
import { normalizarUnidade, resolveUnitFactor } from "../../shared/unidades/conversao.js";
import type { ClienteDoBanco } from "./dish-itens.js";

const GRAFIAS_DE_PORCAO = new Set(["PORCAO", "PORÇAO", "PORC", "PORÇÃO"]);

/** Unidade de rendimento gravada numa grafia só: "PORÇÃO" e "PORCAO" são a mesma, e o prato acha a conversão pela unidade da ficha. */
export function unidadeDeRendimento(valor: string | null | undefined): string {
  const unidade = normalizarUnidade(valor);
  return GRAFIAS_DE_PORCAO.has(unidade) ? "PORÇÃO" : unidade;
}

export type TrocaDeUnidade = { unidadeAntiga: string; unidadeNova: string; fator: number };

/** Diferença aceita entre o que a física manda (5 KG = 5000 G) e o que a pessoa digitou. */
const TOLERANCIA_DA_FISICA = 0.01;
/** A coluna `quantity` do item guarda 4 casas. */
const CASAS_DA_QUANTIDADE = 10_000;

/**
 * Confere o pedido de troca e devolve o fator. Quando as duas unidades são a mesma grandeza (KG ↔ G), a conta está na física e
 * o rendimento novo tem que bater com ela: trocar 5 KG por "5 G" deixaria todo prato pedindo mil vezes menos.
 */
export function planejarTrocaDeUnidade(pedido: { unidadeAntiga: string; quantidadeAntiga: number; unidadeNova: string; quantidadeNova: number }): TrocaDeUnidade | { erro: string } {
  const antiga = normalizarUnidade(pedido.unidadeAntiga);
  const nova = normalizarUnidade(pedido.unidadeNova);
  if (!(pedido.quantidadeAntiga > 0) || !(pedido.quantidadeNova > 0)) return { erro: "Informe o rendimento (maior que zero) na unidade nova." };

  const fisica = resolveUnitFactor(antiga, nova, []);
  if (fisica != null) {
    const esperado = pedido.quantidadeAntiga * fisica;
    if (Math.abs(pedido.quantidadeNova - esperado) > esperado * TOLERANCIA_DA_FISICA) {
      return { erro: `Ao trocar ${antiga} por ${nova}, o mesmo rendimento é ${esperado.toLocaleString("pt-BR", { maximumFractionDigits: 4 })} ${nova} (hoje rende ${pedido.quantidadeAntiga.toLocaleString("pt-BR")} ${antiga}). Ajuste o rendimento ou mantenha a unidade.` };
    }
  }
  return { unidadeAntiga: antiga, unidadeNova: nova, fator: pedido.quantidadeNova / pedido.quantidadeAntiga };
}

/** A nova quantidade e unidade de um item que pede a ficha, ou null quando ele não precisa mudar. */
export function converterUsoDaFicha(item: { quantity: number; unit: string }, troca: TrocaDeUnidade): { quantity: number; unit: string } | null {
  const unidade = normalizarUnidade(item.unit);
  // Já está numa unidade que a nova converte por física (130 G de uma ficha que passou a render em KG): vale como está.
  if (unidade === troca.unidadeNova) return null;
  if (resolveUnitFactor(unidade, troca.unidadeNova, []) != null) return null;
  if (unidade === troca.unidadeAntiga) return { quantity: item.quantity * troca.fator, unit: troca.unidadeNova };
  // Em g/kg de uma ficha que rendia em kg/g: passa pela unidade antiga.
  const paraAAntiga = resolveUnitFactor(unidade, troca.unidadeAntiga, []);
  if (paraAAntiga != null) return { quantity: item.quantity * paraAAntiga * troca.fator, unit: troca.unidadeNova };
  return null;
}

/** Regrava os itens de todas as fichas que usam esta, na unidade nova. Devolve o problema (quantidade que some no arredondamento) ou quantos mudaram. */
export async function reescreverUsosDaFicha(client: ClienteDoBanco, dishId: string, troca: TrocaDeUnidade): Promise<{ problema: string | null; mudados: number }> {
  const usos = await client.dishItem.findMany({ where: { componentDishId: dishId }, select: { id: true, quantity: true, unit: true } });
  let mudados = 0;
  for (const uso of usos) {
    const novo = converterUsoDaFicha({ quantity: Number(uso.quantity), unit: uso.unit }, troca);
    if (!novo) continue;
    const quantidade = Math.round(novo.quantity * CASAS_DA_QUANTIDADE) / CASAS_DA_QUANTIDADE;
    if (!(quantidade > 0)) {
      return { problema: `A quantidade de um prato (${uso.quantity} ${normalizarUnidade(uso.unit)}) ficaria pequena demais em ${troca.unidadeNova}. Mantenha a unidade ou ajuste esse prato antes.`, mudados };
    }
    await client.dishItem.update({ where: { id: uso.id }, data: { quantity: quantidade, unit: novo.unit } });
    mudados += 1;
  }
  return { problema: null, mudados };
}
