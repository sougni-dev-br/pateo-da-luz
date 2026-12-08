// Chave de acesso da NFC-e (44 dígitos) e dígito verificador módulo 11.
// Ordem: cUF(2) AAMM(4) CNPJ(14) mod(2) série(3) nNF(9) tpEmis(1) cNF(8) cDV(1).
import { randomInt } from "node:crypto";
import { anoMesDeSaoPaulo } from "./datas.js";

export const UF_SP = "35";
export const MODELO_NFCE = "65";

/** Pesos 2 a 9 da direita para a esquerda; resto 0 ou 1 dá DV 0. */
export function digitoVerificador(base43: string): number {
  if (!/^\d{43}$/.test(base43)) throw new RangeError("A base da chave precisa de 43 dígitos.");
  let soma = 0;
  let peso = 2;
  for (let i = base43.length - 1; i >= 0; i -= 1) {
    soma += Number(base43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const SEQUENCIAS = new Set(["01234567", "12345678", "23456789", "87654321", "98765432", "76543210"]);

/** NT 2019.001: o cNF não pode repetir o nNF, nem ser dígito repetido ou sequência. */
export function codigoNumericoPrevisivel(codigo: string, numero: number): boolean {
  return Number(codigo) === numero || /^(\d)\1{7}$/.test(codigo) || SEQUENCIAS.has(codigo);
}

/** Código numérico aleatório de 8 dígitos, nunca previsível. */
export function sortearCodigoNumerico(numero: number): string {
  for (;;) {
    const codigo = String(randomInt(0, 100_000_000)).padStart(8, "0");
    if (!codigoNumericoPrevisivel(codigo, numero)) return codigo;
  }
}

export type PartesDaChave = {
  cnpj: string;
  emissao: Date;
  serie: number;
  numero: number;
  tipoEmissao: 1 | 9;
  codigoNumerico: string;
};

export function montarChave(p: PartesDaChave): { chave: string; digito: number } {
  if (!/^\d{14}$/.test(p.cnpj)) throw new RangeError("CNPJ do emitente inválido para a chave.");
  if (!Number.isInteger(p.serie) || p.serie < 0 || p.serie > 999) throw new RangeError("Série fora de 0 a 999.");
  if (!Number.isInteger(p.numero) || p.numero < 1 || p.numero > 999_999_999) throw new RangeError("Número da nota fora de 1 a 999.999.999.");
  if (!/^\d{8}$/.test(p.codigoNumerico)) throw new RangeError("Código numérico precisa de 8 dígitos.");
  const base = UF_SP + anoMesDeSaoPaulo(p.emissao) + p.cnpj + MODELO_NFCE
    + String(p.serie).padStart(3, "0") + String(p.numero).padStart(9, "0")
    + String(p.tipoEmissao) + p.codigoNumerico;
  const digito = digitoVerificador(base);
  return { chave: base + digito, digito };
}
