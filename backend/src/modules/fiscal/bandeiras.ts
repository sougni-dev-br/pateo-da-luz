// Bandeiras de cartão (tBand da NFC-e). Conferida em 07/12/2026 contra a "Tabela de bandeiras de cartões de
// crédito/débito" do Portal Nacional da NF-e (publicada em 16/03/2021, vigente): 01–27 e 99.
export const BANDEIRAS: Readonly<Record<string, string>> = {
  "01": "Visa", "02": "Mastercard", "03": "American Express", "04": "Sorocred", "05": "Diners Club", "06": "Elo",
  "07": "Hipercard", "08": "Aura", "09": "Cabal", "10": "Alelo", "11": "Banes Card", "12": "CalCard", "13": "Credz",
  "14": "Discover", "15": "GoodCard", "16": "GreenCard", "17": "Hiper", "18": "JCB", "19": "Mais", "20": "MaxVan",
  "21": "Policard", "22": "RedeCompras", "23": "Sodexo", "24": "ValeCard", "25": "Verocheque", "26": "VR", "27": "Ticket",
  "99": "Outra",
};

export const CODIGOS_BANDEIRA = Object.keys(BANDEIRAS) as [string, ...string[]];

/** Formas que levam o grupo de cartão na nota (bandeira e credenciadora). */
export const FORMAS_COM_CARTAO = new Set(["CREDITO", "DEBITO"]);

/** Formas que passam no aparelho de cartão (têm maquininha, NSU e autorização). O vale não leva grupo de cartão na nota. */
export const FORMAS_NA_MAQUININHA = new Set([...FORMAS_COM_CARTAO, "VALE_REFEICAO", "VALE_ALIMENTACAO"]);
