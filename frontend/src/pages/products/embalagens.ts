// Regras da seção "Embalagens de compra" do cadastro de produto.
// Funções puras: a tela só desenha o que elas devolvem.

export type ConversaoDoForm = {
  fromUnit: string;
  toUnit: string;
  factor: string;
  averagePackageWeight: string;
  notes: string;
  isActive: boolean;
};

// Mesmo critério do backend (product-conversoes.ts): vírgula, ponto e vírgula
// ou espaço no meio é uma lista ("PCT, CX, FD"), não uma unidade.
const UNIDADE_COM_LISTA = /[\s,;]/;

export function unidadeValida(codigo: string): boolean {
  const c = codigo.trim();
  return c.length > 0 && !UNIDADE_COM_LISTA.test(c);
}

/** Aceita "12", "0,5", "0.5" e "1.000,5". Devolve null quando não é número. */
export function lerFator(texto: string): number | null {
  const t = texto.trim();
  if (!t) return null;
  const limpo = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  if (!/^\d+(\.\d+)?$/.test(limpo)) return null;
  return Number(limpo);
}

export function formatarNumero(n: number): string {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 6 });
}

// Medidas em que dá para dizer quanto pesa/rende uma embalagem mesmo com o estoque
// contado em outra unidade (ex.: estoque em pacote, "1 PCT = 500 g").
export const MEDIDAS_DA_EMBALAGEM = ["G", "KG", "ML", "L"] as const;
const IRMA_DA_MEDIDA: Record<string, { unidade: string; vezes: number }> = {
  G: { unidade: "KG", vezes: 0.001 },
  KG: { unidade: "G", vezes: 1000 },
  ML: { unidade: "L", vezes: 0.001 },
  L: { unidade: "ML", vezes: 1000 }
};

// Mesma tabela do backend (shared/unidades/conversao.ts): "GR" é "G", "UND" é "UN".
const SINONIMOS: Record<string, string> = {
  UNI: "UN", UND: "UN", UNIDADE: "UN", UNIDADES: "UN",
  PECA: "PÇ", "PEÇA": "PÇ", PECAS: "PÇ", "PEÇAS": "PÇ",
  CAIXA: "CX", PCTE: "PCT", PACOTE: "PCT", FARDO: "FD",
  LT: "L", LTS: "L", LITRO: "L", LITROS: "L",
  GR: "G", GRS: "G", GRAMA: "G", GRAMAS: "G",
  K: "KG", KGS: "KG", QUILO: "KG", KILO: "KG"
};

function canonica(unidade: string): string {
  const u = unidade.trim().toUpperCase().replace(/\.+$/, "");
  return SINONIMOS[u] ?? u;
}

const ehMedida = (unidade: string) => canonica(unidade) in IRMA_DA_MEDIDA;

/** A irmã é a mesma grandeza em outra escala (G e KG, ML e L). */
const saoIrmas = (a: string, b: string) => IRMA_DA_MEDIDA[canonica(a)]?.unidade === canonica(b);

/**
 * Destino que descreve quanto pesa cada unidade de contagem. Só vale quando o
 * estoque NÃO é contado em peso/volume: em KG, "500 G" é só uma forma de dizer 0,5 KG.
 */
export function destinoDescreveEmbalagem(destino: string | undefined, contagem: string): boolean {
  return !!contagem && !ehMedida(contagem) && ehMedida(destino ?? "");
}

/**
 * Unidades que o destino aceita: a de contagem primeiro. Estoque em peso/volume só
 * aceita a mesma grandeza; os demais aceitam as quatro medidas.
 */
export function opcoesDeDestino(contagem: string): string[] {
  if (!contagem) return [];
  if (ehMedida(contagem)) return [contagem, IRMA_DA_MEDIDA[canonica(contagem)].unidade];
  return [contagem, ...MEDIDAS_DA_EMBALAGEM];
}

/** Quanto entra no estoque, já na unidade de contagem ("500 G" com estoque em KG = 0,5). */
function naUnidadeDeContagem(valor: number, destino: string, contagem: string): number {
  return destino && saoIrmas(destino, contagem) ? arredondar(valor * IRMA_DA_MEDIDA[canonica(destino)].vezes) : valor;
}

const arredondar = (n: number) => Math.round(n * 1e9) / 1e9;

const liga = (c: ConversaoDoForm, a: string, b: string) =>
  (canonica(c.fromUnit) === canonica(a) && canonica(c.toUnit) === canonica(b)) ||
  (canonica(c.fromUnit) === canonica(b) && canonica(c.toUnit) === canonica(a));

/**
 * Quantas unidades de contagem a nota em `origem` já faz entrar, pelo cadastro
 * (direto ou invertido). null quando não há linha entre as duas.
 */
function conversaoDaNota(origem: string, contagem: string, existentes: ConversaoDoForm[]) {
  const linha = existentes.find((c) => liga(c, origem, contagem));
  if (!linha) return null;
  const n = lerFator(linha.factor);
  const fator = n == null || n <= 0 ? null : canonica(linha.fromUnit) === canonica(origem) ? n : 1 / n;
  return { fator, ativa: linha.isActive };
}

export type ProblemaDoRascunho =
  | "sem-contagem"
  | "sem-origem"
  | "origem-igual-contagem"
  | "fator-invalido"
  | "ja-cadastrada"
  | "medida-ja-cadastrada"
  | "origem-em-medida"
  | "nota-inativa"
  | null;

export function mensagemDoProblema(problema: ProblemaDoRascunho, origem: string, contagem: string): string {
  switch (problema) {
    case "sem-contagem":
      return "Antes, escolha a unidade padrão (ou a de estoque) do produto, na parte de cima desta aba: é nela que o estoque é contado.";
    case "origem-igual-contagem":
      return `Escolha uma embalagem diferente de ${contagem}. Se a nota já vem em ${contagem}, não precisa de conversão.`;
    case "fator-invalido":
      return "Digite quantas unidades vêm em cada embalagem, com um número maior que zero (ex.: 12 ou 0,5).";
    case "ja-cadastrada":
      return `Já existe uma conversão de ${origem} para ${contagem}. Remova a antiga se quiser trocar o número.`;
    case "medida-ja-cadastrada":
      return `Já está cadastrado quanto pesa cada ${contagem}. Remova as linhas antigas (peso ou volume) se quiser trocar.`;
    case "origem-em-medida":
      return `${origem} já é peso ou volume: não dá para contar como embalagem. Escolha a embalagem que vem na nota.`;
    case "nota-inativa":
      return `A conversão de ${origem} para ${contagem} está inativa. Remova a linha antiga antes de cadastrar.`;
    default:
      return "";
  }
}

export function diagnosticarRascunho(input: {
  origem: string;
  fator: string;
  contagem: string;
  existentes: ConversaoDoForm[];
  /** Quantas unidades de `origem` vêm na nota para entrarem `fator` (padrão 1). */
  quantidade?: string;
  /** Unidade em que se descreve a embalagem; vazio ou igual à contagem = entra no estoque. */
  destino?: string;
}): ProblemaDoRascunho {
  const { origem, fator, contagem, existentes, quantidade = "1", destino = "" } = input;
  if (!contagem) return "sem-contagem";
  if (!origem) return "sem-origem";
  const descreve = destinoDescreveEmbalagem(destino, contagem);
  const mesmaDaContagem = canonica(origem) === canonica(contagem);
  if (!descreve && mesmaDaContagem) return "origem-igual-contagem";
  const n = lerFator(fator);
  const q = lerFator(quantidade);
  if (n == null || n <= 0 || q == null || q <= 0) return "fator-invalido";
  if (descreve) {
    if (!mesmaDaContagem && ehMedida(origem)) return "origem-em-medida";
    if (conversaoDaNota(origem, contagem, existentes)?.ativa === false) return "nota-inativa";
    // g e kg (ou ml e l) são a mesma informação: qualquer uma já cadastrada trava.
    const irma = IRMA_DA_MEDIDA[canonica(destino)].unidade;
    const jaTem = existentes.some((c) => liga(c, contagem, destino) || liga(c, contagem, irma));
    return jaTem ? "medida-ja-cadastrada" : null;
  }
  return existentes.some((c) => liga(c, origem, contagem)) ? "ja-cadastrada" : null;
}

/** "10 CX na nota = 120 UN no estoque" (ou "50 L na nota = 1 BARRIL no estoque"). Null enquanto faltar dado. */
export function exemploAoVivo(
  origem: string, fator: string, contagem: string, quantidade = "1", destino = "", existentes: ConversaoDoForm[] = []
): string | null {
  const n = lerFator(fator);
  const q = lerFator(quantidade);
  if (!origem || !contagem || n == null || n <= 0 || q == null || q <= 0) return null;
  if (destinoDescreveEmbalagem(destino, contagem)) {
    if (canonica(origem) === canonica(contagem)) {
      return `Cada ${contagem} pesa ${formatarNumero(n / q)} ${destino}. O estoque continua em ${contagem}.`;
    }
    const porNota = conversaoDaNota(origem, contagem, existentes)?.fator ?? 1;
    return `Cada ${origem} na nota entra como ${formatarNumero(porNota)} ${contagem} no estoque, e cada ${contagem} pesa ${formatarNumero(n / q / porNota)} ${destino}.`;
  }
  const entra = naUnidadeDeContagem(n, destino, contagem);
  if (q === 1) return `Exemplo: 10 ${origem} na nota = ${formatarNumero(10 * entra)} ${contagem} no estoque.`;
  return `Exemplo: ${formatarNumero(q)} ${origem} na nota = ${formatarNumero(entra)} ${contagem} no estoque.`;
}

/** Texto da conversão já cadastrada: "1 CX = 12 UN"; fator fracionário vira o lado inteiro ("50 L = 1 BARRIL"). */
export function descreverConversao(c: ConversaoDoForm): string {
  const n = lerFator(c.factor);
  if (n == null) return `1 ${c.fromUnit} = ${c.factor} ${c.toUnit}`;
  const inverso = n > 0 && n < 1 ? Math.round((1 / n) * 1e6) / 1e6 : null;
  if (inverso != null && Number.isInteger(inverso)) return `${formatarNumero(inverso)} ${c.fromUnit} = 1 ${c.toUnit}`;
  return `1 ${c.fromUnit} = ${formatarNumero(n)} ${c.toUnit}`;
}

/** Unidade que não dá para usar (ex.: "PCT, CX, FD" gravada por engano). */
export function conversaoComUnidadeInvalida(c: ConversaoDoForm): boolean {
  return !unidadeValida(c.fromUnit) || !unidadeValida(c.toUnit);
}

/** Linha nova no formato que o backend espera; peso e observação ficam vazios. */
export function montarConversao(origem: string, fator: string, contagem: string, quantidade = "1"): ConversaoDoForm {
  const n = lerFator(fator) as number;
  const q = lerFator(quantidade) as number;
  // Guarda sempre "quanto entra por 1 unidade da nota": 50 L = 1 BARRIL vira 1 L = 0,02 BARRIL.
  const porUnidade = Math.round((n / q) * 1e9) / 1e9;
  return { fromUnit: origem, toUnit: contagem, factor: String(porUnidade), averagePackageWeight: "", notes: "", isActive: true };
}

/** "12.000000" -> "12"; texto que não é número volta como veio. */
export function fatorLegivel(factor: string): string {
  const n = lerFator(factor);
  return n == null ? factor : formatarNumero(n);
}

const linhaNova = (fromUnit: string, toUnit: string, factor: number): ConversaoDoForm => ({
  fromUnit, toUnit, factor: String(arredondar(factor)), averagePackageWeight: "", notes: "", isActive: true
});

/**
 * Todas as linhas que uma embalagem nova precisa. Só chame com o rascunho sem
 * problema (diagnosticarRascunho).
 *
 * - Entrada no estoque: uma linha origem -> contagem (500 G com estoque em KG vira 0,5).
 * - Peso da unidade ("1 PCT = 500 G", estoque em UN): PCT -> UN = 1, UN -> G = 500 e
 *   UN -> KG = 0,5 (a ficha técnica não encadeia conversões, então a irmã também é gravada).
 *   Se a nota já entra como N unidades (PCT -> UN = 12), o peso informado é dividido por N.
 */
export function montarConversoes(input: {
  origem: string; fator: string; contagem: string; quantidade?: string; destino?: string; existentes?: ConversaoDoForm[];
}): ConversaoDoForm[] {
  const { origem, fator, contagem, quantidade = "1", destino = "", existentes = [] } = input;
  const n = lerFator(fator) as number;
  const q = lerFator(quantidade) as number;
  if (!destinoDescreveEmbalagem(destino, contagem)) {
    return [montarConversao(origem, String(naUnidadeDeContagem(n, destino, contagem)).replace(".", ","), contagem, quantidade)];
  }

  const medida = canonica(destino);
  const irma = IRMA_DA_MEDIDA[medida];
  const linhas: ConversaoDoForm[] = [];
  let porNota = 1;
  if (canonica(origem) !== canonica(contagem)) {
    const jaEntra = conversaoDaNota(origem, contagem, existentes);
    if (jaEntra?.fator) porNota = jaEntra.fator;
    else linhas.push(linhaNova(origem, contagem, 1));
  }
  const porUnidade = n / q / porNota;
  linhas.push(linhaNova(contagem, medida, porUnidade), linhaNova(contagem, irma.unidade, porUnidade * irma.vezes));
  return linhas;
}
