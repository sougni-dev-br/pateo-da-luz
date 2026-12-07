// CPF/CNPJ do consumidor (opcional na NFC-e). Guardado só com dígitos.

const soDigitos = (texto: string) => texto.replace(/\D/g, "");

const todosIguais = (digitos: string) => /^(\d)\1+$/.test(digitos);

function digitoVerificador(base: string, pesos: number[]) {
  const soma = base.split("").reduce((total, d, i) => total + Number(d) * pesos[i], 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

export function cpfValido(texto: string) {
  const d = soDigitos(texto);
  if (d.length !== 11 || todosIguais(d)) return false;
  const d1 = digitoVerificador(d.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = digitoVerificador(d.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(d[9]) && d2 === Number(d[10]);
}

export function cnpjValido(texto: string) {
  const d = soDigitos(texto);
  if (d.length !== 14 || todosIguais(d)) return false;
  const d1 = digitoVerificador(d.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = digitoVerificador(d.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(d[12]) && d2 === Number(d[13]);
}

export type DocumentoDoConsumidor = { documento: string; tipo: "CPF" | "CNPJ" };

/** Devolve o documento normalizado ou null se inválido. */
export function documentoDoConsumidor(texto: string): DocumentoDoConsumidor | null {
  const d = soDigitos(texto);
  if (d.length === 11 && cpfValido(d)) return { documento: d, tipo: "CPF" };
  if (d.length === 14 && cnpjValido(d)) return { documento: d, tipo: "CNPJ" };
  return null;
}
