export type TelefoneNormalizado = { ok: true; telefone: string } | { ok: false; erro: string };

const DDI_BRASIL = "55";
/** Limites do E.164, contando o código do país. */
const MIN_INTERNACIONAL = 8;
const MAX_INTERNACIONAL = 15;

/** Marcas invisíveis que acompanham números copiados de contatos e mensageiros. */
const MARCAS_DE_DIRECAO = /[‎‏‪-‮⁦-⁩]/g;

const recusa =(erro: string): TelefoneNormalizado => ({ ok: false, erro });

function brasileiro(nacional: string): TelefoneNormalizado {
  const ddd = nacional.slice(0, 2);
  if ((nacional.length !== 10 && nacional.length !== 11) || ddd.includes("0")) {
    return recusa("Informe o telefone com DDD (ex.: 11 90000-0000).");
  }
  const primeiro = nacional[2];
  if (nacional.length === 11) {
    if (primeiro !== "9") return recusa("Número de celular precisa começar com 9 depois do DDD.");
  } else if ("6789".includes(primeiro)) {
    return recusa("Parece um celular antigo: falta o 9 depois do DDD.");
  } else if (!"2345".includes(primeiro)) {
    return recusa("Telefone inválido.");
  }
  return { ok: true, telefone: `+${DDI_BRASIL}${nacional}` };
}

function internacional(digitos: string): TelefoneNormalizado {
  if (digitos.startsWith(DDI_BRASIL)) return brasileiro(digitos.slice(DDI_BRASIL.length));
  if (digitos.length < MIN_INTERNACIONAL || digitos.length > MAX_INTERNACIONAL || digitos.startsWith("0")) {
    return recusa("Telefone internacional inválido.");
  }
  return { ok: true, telefone: `+${digitos}` };
}

/**
 * Telefone em E.164, a chave que impede o mesmo cliente de ser cadastrado duas vezes. Sem "+"
 * (ou "00") o número é lido como brasileiro; número estrangeiro precisa do código do país.
 */
export function normalizarTelefone(entrada: string): TelefoneNormalizado {
  const texto = entrada.replace(MARCAS_DE_DIRECAO, "").trim();
  if (!texto) return recusa("Informe o telefone.");
  if (!/^\+?[\d\s().-]+$/.test(texto)) return recusa("O telefone aceita apenas números, espaços, parênteses e hífen.");

  const digitos = texto.replace(/\D/g, "");
  if (texto.startsWith("+") || digitos.startsWith("00")) {
    // "(0)" é o zero de discagem nacional, que não se disca junto com o código do país.
    const semZeroNacional = texto.replace("(0)", "").replace(/\D/g, "");
    return internacional(texto.startsWith("+") ? semZeroNacional : semZeroNacional.slice(2));
  }

  const semZeros = digitos.replace(/^0+/, "");
  if ((semZeros.length === 12 || semZeros.length === 13) && semZeros.startsWith(DDI_BRASIL)) {
    return brasileiro(semZeros.slice(DDI_BRASIL.length));
  }
  if (semZeros.length > 11) return recusa("Para número estrangeiro, comece com + e o código do país.");
  return brasileiro(semZeros);
}
