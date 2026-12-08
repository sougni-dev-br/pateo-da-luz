// Divisão da conta em partes iguais com itens proporcionais (docs/PDV_CONTA_DIVIDIDA_PLANO.md §4). Puro, sem banco.
// Só o valor bruto de cada item é repartido em centavos, por rodízio contínuo: cada parte fica com o bruto total ÷ N
// (±1 centavo) e o resultado é sempre o mesmo para a mesma conta. Desconto, acréscimo e taxa de cada item seguem o
// bruto da parte, o que garante desconto ≤ bruto em cada fração (a SEFAZ recusa desconto maior que o produto).
import { Prisma } from "@prisma/client";

import { arredondar, dinheiro, ratear, somar, ZERO, type Dinheiro, type ValorDinheiro } from "../../shared/dinheiro.js";

export const MAXIMO_DE_PARTES = 20;
/** Mínimo de produtos (valor bruto) por parte: sem isso, sairia parte sem item. */
export const MINIMO_POR_PARTE = dinheiro("1.00");
/** qCom/qTrib da NFC-e: 4 casas. */
const UNIDADES_POR_QUANTIDADE = 10_000;
const CASAS_DO_UNITARIO = 10;

export class DivisaoInvalida extends Error {}

export type ItemParaDividir = {
  itemId: string;
  descricao: string;
  quantidade: ValorDinheiro;
  valorBruto: ValorDinheiro;
  desconto: ValorDinheiro;
  acrescimo: ValorDinheiro;
  taxaServico: ValorDinheiro;
};

export type FracaoDoItem = {
  itemId: string;
  valorBruto: Dinheiro;
  desconto: Dinheiro;
  acrescimo: Dinheiro;
  taxaServico: Dinheiro;
  quantidadeFiscal: Dinheiro;
  valorUnitarioFiscal: Dinheiro;
};

export type ParteCalculada = { itens: FracaoDoItem[]; taxaServico: Dinheiro; total: Dinheiro };

const emCentavos = (v: ValorDinheiro) => arredondar(v).times(100).toNumber();
const deCentavos = (c: number) => dinheiro(c).dividedBy(100);

/** Reparte um inteiro na proporção dos pesos (maior peso leva a sobra), usando o rateio de centavos do PDV. */
const ratearInteiro = (total: number, pesos: ValorDinheiro[]) => ratear(deCentavos(total), pesos).map((v) => v.times(100).toNumber());

/** Bruto de cada item repartido entre as N partes, com o ponteiro do rodízio continuando de um item para o outro. */
function brutosPorRodizio(itens: ItemParaDividir[], n: number): number[][] {
  let ponteiro = 0;
  return itens.map((item) => {
    const centavos = emCentavos(item.valorBruto);
    const base = Math.floor(centavos / n);
    const sobra = centavos - base * n;
    const partes = Array.from({ length: n }, () => base);
    for (let j = 0; j < sobra; j += 1) partes[(ponteiro + j) % n] += 1;
    ponteiro = (ponteiro + sobra) % n;
    return partes;
  });
}

/** Quantidade de cada parte, na proporção do bruto dela, com 4 casas; toda parte com valor recebe quantidade > 0. */
function quantidadesDoItem(item: ItemParaDividir, brutos: number[]): number[] {
  const unidades = dinheiro(item.quantidade).times(UNIDADES_POR_QUANTIDADE).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  const comValor = brutos.filter((b) => b > 0).length;
  if (unidades < comValor) {
    throw new DivisaoInvalida(`O item "${item.descricao}" tem quantidade pequena demais para dividir em ${comValor} partes.`);
  }
  const quantidades = ratearInteiro(unidades, brutos);
  // Uma parte com valor e quantidade zero não fecha na nota: tira uma unidade de quem tem mais.
  for (let k = 0; k < brutos.length; k += 1) {
    if (brutos[k] === 0 || quantidades[k] > 0) continue;
    const doador = quantidades.indexOf(Math.max(...quantidades));
    quantidades[doador] -= 1;
    quantidades[k] = 1;
  }
  return quantidades;
}

function fracoesDoItem(item: ItemParaDividir, brutos: number[]): Array<FracaoDoItem | null> {
  const pesos = brutos.map(deCentavos);
  const descontos = ratear(item.desconto, pesos);
  const acrescimos = ratear(item.acrescimo, pesos);
  const taxas = ratear(item.taxaServico, pesos);
  if (emCentavos(item.valorBruto) === 0) {
    // Item sem valor (cortesia): vai inteiro na primeira parte, como iria na nota única.
    return brutos.map((_b, k) => (k === 0
      ? { itemId: item.itemId, valorBruto: ZERO, desconto: ZERO, acrescimo: arredondar(item.acrescimo), taxaServico: arredondar(item.taxaServico), quantidadeFiscal: dinheiro(item.quantidade), valorUnitarioFiscal: ZERO }
      : null));
  }
  const quantidades = quantidadesDoItem(item, brutos);
  return brutos.map((b, k) => {
    if (b === 0) return null;
    const valorBruto = deCentavos(b);
    const quantidadeFiscal = dinheiro(quantidades[k]).dividedBy(UNIDADES_POR_QUANTIDADE);
    const valorUnitarioFiscal = valorBruto.dividedBy(quantidadeFiscal).toDecimalPlaces(CASAS_DO_UNITARIO, Prisma.Decimal.ROUND_HALF_UP);
    if (!arredondar(quantidadeFiscal.times(valorUnitarioFiscal)).equals(valorBruto)) {
      throw new DivisaoInvalida(`O item "${item.descricao}" não fecha quantidade × preço na parte ${k + 1}.`);
    }
    return { itemId: item.itemId, valorBruto, desconto: descontos[k], acrescimo: acrescimos[k], taxaServico: taxas[k], quantidadeFiscal, valorUnitarioFiscal };
  });
}

/** Divide os itens (já com desconto, acréscimo e taxa rateados por item) em `pessoas` partes. */
export function dividirConta(itens: ItemParaDividir[], pessoas: number): ParteCalculada[] {
  if (!Number.isInteger(pessoas) || pessoas < 1 || pessoas > MAXIMO_DE_PARTES) {
    throw new DivisaoInvalida(`A conta divide em 1 a ${MAXIMO_DE_PARTES} partes.`);
  }
  if (itens.length === 0) throw new DivisaoInvalida("Conta sem itens para dividir.");
  for (const item of itens) {
    if (dinheiro(item.desconto).greaterThan(item.valorBruto)) throw new DivisaoInvalida(`O desconto do item "${item.descricao}" passa do valor dele.`);
  }
  const brutoTotal = somar(...itens.map((i) => i.valorBruto));
  if (brutoTotal.lessThan(MINIMO_POR_PARTE.times(pessoas))) {
    throw new DivisaoInvalida(`Cada parte precisa de pelo menos R$ ${MINIMO_POR_PARTE.toFixed(2)} em produtos: esta conta divide em até ${brutoTotal.dividedBy(MINIMO_POR_PARTE).floor().toString()} partes.`);
  }
  const brutos = brutosPorRodizio(itens, pessoas);
  const fracoes = itens.map((item, i) => fracoesDoItem(item, brutos[i]));
  return Array.from({ length: pessoas }, (_v, k) => {
    const daParte = fracoes.map((f) => f[k]).filter((f): f is FracaoDoItem => f !== null);
    const taxaServico = arredondar(somar(...daParte.map((f) => f.taxaServico)));
    const total = arredondar(somar(...daParte.map((f) => f.valorBruto.minus(f.desconto).plus(f.acrescimo).plus(f.taxaServico))));
    return { itens: daParte, taxaServico, total };
  });
}

/** O que sobra de cada item depois de tirar as frações das partes já concluídas (para redividir o restante). */
export function restanteDosItens(itens: ItemParaDividir[], jaConcluidas: Array<Pick<FracaoDoItem, "itemId" | "valorBruto" | "desconto" | "acrescimo" | "taxaServico" | "quantidadeFiscal">>): ItemParaDividir[] {
  return itens.map((item) => {
    const usadas = jaConcluidas.filter((f) => f.itemId === item.itemId);
    const menos = (campo: "valorBruto" | "desconto" | "acrescimo" | "taxaServico") => arredondar(dinheiro(item[campo]).minus(somar(...usadas.map((f) => f[campo]))));
    return {
      ...item,
      quantidade: dinheiro(item.quantidade).minus(somar(...usadas.map((f) => f.quantidadeFiscal))),
      valorBruto: menos("valorBruto"), desconto: menos("desconto"), acrescimo: menos("acrescimo"), taxaServico: menos("taxaServico"),
    };
  }).filter((item) => dinheiro(item.quantidade).greaterThan(0) && !(emCentavos(item.valorBruto) === 0 && emCentavos(item.acrescimo) === 0 && emCentavos(item.taxaServico) === 0));
}
