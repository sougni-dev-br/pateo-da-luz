// Montagem de XML sem biblioteca: a nota é pequena e a ordem dos campos é a do XSD, então um
// construtor de texto basta. Sem espaços entre as tags (a SEFAZ recusa) e com escape de tudo que entra.
import { arredondar, type ValorDinheiro } from "../../../shared/dinheiro.js";
import { Prisma } from "@prisma/client";

export type No = string | null | undefined | false | No[];

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
export const escapar = (texto: string) => texto.replace(/[&<>"']/g, (c) => ESCAPES[c]);

const juntar = (filhos: No[]): string => filhos.flat(Infinity as 1).filter((f): f is string => typeof f === "string").join("");

/** Elemento com filhos já montados. Sem filhos, some (grupos opcionais vazios não vão para o XML). */
export function grupo(nome: string, filhos: No[], atributos = ""): string {
  const corpo = juntar(filhos);
  return corpo ? `<${nome}${atributos}>${corpo}</${nome}>` : "";
}

/** Campo de texto: escapado. Vazio ou nulo, some. */
export function campo(nome: string, valor: string | number | null | undefined): string {
  if (valor === null || valor === undefined || valor === "") return "";
  return `<${nome}>${escapar(String(valor))}</${nome}>`;
}

const SUBSTITUTOS: Array<[RegExp, string]> = [
  [/[‘’‚′]/g, "'"],
  [/[“”„″]/g, "\""],
  [/[–—−]/g, "-"],
  [/…/g, "..."],
  [/[   ]/g, " "],
];

/**
 * Texto livre (descrição, razão social…) no padrão TString do leiaute: só caracteres de espaço a ÿ,
 * sem espaço no começo/fim nem espaços repetidos. O que não cabe em Latin-1 (emoji etc.) sai.
 */
export function textoFiscal(texto: string, maximo: number): string {
  let t = texto.normalize("NFC");
  for (const [de, para] of SUBSTITUTOS) t = t.replace(de, para);
  t = t.replace(/\s+/g, " ");
  t = Array.from(t).filter((c) => { const n = c.codePointAt(0) ?? 0; return n >= 0x20 && n <= 0xff && n !== 0x7f; }).join("");
  t = t.replace(/\s+/g, " ").trim();
  return Array.from(t).slice(0, maximo).join("").trim();
}

export const moeda = (valor: ValorDinheiro) => arredondar(valor).toFixed(2);

/**
 * Decimal com até `maximo` casas e no mínimo `minimo` (vUnCom aceita até 10; sem zeros sobrando).
 */
export function decimalVariavel(valor: ValorDinheiro, minimo: number, maximo: number): string {
  const d = new Prisma.Decimal(valor).toDecimalPlaces(maximo, Prisma.Decimal.ROUND_HALF_UP);
  const casas = Math.max(minimo, Math.min(maximo, d.decimalPlaces()));
  return d.toFixed(casas);
}
