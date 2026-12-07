// Helper único de dinheiro do PDV: Decimal (decimal.js do Prisma), nunca float.
// Arredondamento único: meio para cima, 2 casas. Rateios distribuem os centavos que sobram,
// para a soma das partes bater exatamente com o total.
import { Prisma } from "@prisma/client";

export type Dinheiro = Prisma.Decimal;
export type ValorDinheiro = Prisma.Decimal.Value;

const Decimal = Prisma.Decimal;

export const dinheiro = (valor: ValorDinheiro) => new Decimal(valor);
export const ZERO = new Decimal(0);

export const arredondar = (valor: ValorDinheiro) => new Decimal(valor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export const somar = (...valores: ValorDinheiro[]) =>
  valores.reduce<Dinheiro>((total, valor) => total.plus(valor), ZERO);

/** `percentual` em pontos (10 = 10%). */
export const percentualDe = (base: ValorDinheiro, percentual: ValorDinheiro) =>
  arredondar(new Decimal(base).times(percentual).dividedBy(100));

export const multiplicar = (a: ValorDinheiro, b: ValorDinheiro) => arredondar(new Decimal(a).times(b));

export const maximo = (a: ValorDinheiro, b: ValorDinheiro) => Decimal.max(a, b);
export const minimo = (a: ValorDinheiro, b: ValorDinheiro) => Decimal.min(a, b);

const emCentavos = (valor: ValorDinheiro) => arredondar(valor).times(100).toNumber();
const deCentavos = (centavos: number) => new Decimal(centavos).dividedBy(100);

/**
 * Reparte `total` na proporção dos `pesos`. Os centavos que sobram do arredondamento vão,
 * um a um, para os maiores pesos (empate: o que vem primeiro). Pesos todos zero: tudo no primeiro.
 */
export function ratear(total: ValorDinheiro, pesos: ValorDinheiro[]): Dinheiro[] {
  if (pesos.length === 0) return [];
  const totalCentavos = emCentavos(total);
  const pesosDecimais = pesos.map((peso) => new Decimal(peso));
  const somaPesos = somar(...pesosDecimais);
  if (somaPesos.isZero()) return pesos.map((_p, i) => deCentavos(i === 0 ? totalCentavos : 0));

  const partes = pesosDecimais.map((peso) => new Decimal(totalCentavos).times(peso).dividedBy(somaPesos).floor().toNumber());
  let sobra = totalCentavos - partes.reduce((a, b) => a + b, 0);
  const ordem = pesosDecimais.map((peso, indice) => ({ peso, indice }))
    .sort((a, b) => b.peso.comparedTo(a.peso) || a.indice - b.indice);
  for (let i = 0; sobra > 0; i = (i + 1) % ordem.length, sobra -= 1) partes[ordem[i].indice] += 1;
  return partes.map(deCentavos);
}

/** Divide `total` em `partes` iguais; os centavos que sobram vão para as primeiras. */
export function dividirIgual(total: ValorDinheiro, partes: number): Dinheiro[] {
  if (!Number.isInteger(partes) || partes < 1) throw new RangeError("Número de partes inválido.");
  const totalCentavos = emCentavos(total);
  const base = Math.floor(totalCentavos / partes);
  const sobra = totalCentavos - base * partes;
  return Array.from({ length: partes }, (_v, i) => deCentavos(base + (i < sobra ? 1 : 0)));
}

/** Texto com 2 casas, ponto decimal: o formato que vai para o JSON. */
export const comoTexto = (valor: ValorDinheiro) => arredondar(valor).toFixed(2);
