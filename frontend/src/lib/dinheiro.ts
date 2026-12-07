// Dinheiro do PDV na tela: centavos inteiros (exatos), nunca float. Serve só para a prévia;
// quem decide o valor é o backend (shared/dinheiro.ts). Os dois rodam os mesmos casos de teste.

export type Centavos = number;

/** "12.50", "12,5", 12.5 → 1250. Arredonda meio para cima na 3ª casa. Texto inválido → NaN. */
export function centavos(valor: string | number | null | undefined): Centavos {
  if (valor === null || valor === undefined) return 0;
  let texto = String(valor).trim().replace(/\s/g, "").replace(/^R\$/i, "");
  // Jeito brasileiro: "1.250,50" (ponto de milhar + vírgula) e "1.000" (só milhar, primeiro grupo sem zero à esquerda).
  if (texto.includes(",")) texto = texto.replace(/\./g, "").replace(",", ".");
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(texto)) texto = texto.replace(/\./g, "");
  if (!/^-?\d*(\.\d*)?$/.test(texto) || texto === "" || texto === "." || texto === "-") return Number.NaN;
  const negativo = texto.startsWith("-");
  const [inteiro = "0", fracao = ""] = texto.replace("-", "").split(".");
  const tres = (fracao + "000").slice(0, 3);
  let total = Number(inteiro || "0") * 100 + Number(tres.slice(0, 2));
  if (Number(tres[2]) >= 5) total += 1;
  return negativo ? -total : total;
}

/** 1250 → "12.50" (formato do JSON). */
export function emTexto(valor: Centavos): string {
  const negativo = valor < 0;
  const abs = Math.abs(valor);
  return `${negativo ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const formatoReais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** 1250 ou "12.50" → "R$ 12,50". */
export function reais(valor: Centavos | string): string {
  const c = typeof valor === "string" ? centavos(valor) : valor;
  return Number.isNaN(c) ? "—" : formatoReais.format(c / 100);
}

/** Percentual em pontos (10 = 10%), meio para cima. */
export function percentualDe(base: Centavos, percentual: string | number): Centavos {
  // pontos com até 2 casas → inteiro em centésimos de ponto, para não usar float
  const pontos = centavos(percentual);
  return Math.floor((base * pontos + 5000) / 10000);
}

export type Desconto = { tipo: "PERCENTUAL" | "VALOR"; valor: string } | null;

export type EntradaTotais = {
  valoresBrutos: string[];
  taxa: string;
  taxaRemovida: boolean;
  desconto: Desconto;
  acrescimo: string;
};

export type Totais = { subtotal: Centavos; taxaServico: Centavos; desconto: Centavos; acrescimo: Centavos; total: Centavos };

/** Mesmas regras do backend: taxa sobre os itens antes do desconto; desconto só sobre os itens. */
export function calcularTotais(e: EntradaTotais): Totais {
  const subtotal = e.valoresBrutos.reduce((s, v) => s + centavos(v), 0);
  const taxaServico = e.taxaRemovida ? 0 : percentualDe(subtotal, e.taxa);
  let desconto = 0;
  if (e.desconto) desconto = e.desconto.tipo === "PERCENTUAL" ? percentualDe(subtotal, e.desconto.valor) : centavos(e.desconto.valor);
  desconto = Math.min(Math.max(desconto, 0), subtotal);
  const acrescimo = centavos(e.acrescimo);
  return { subtotal, taxaServico, desconto, acrescimo, total: subtotal - desconto + acrescimo + taxaServico };
}

/** Partes iguais; os centavos que sobram vão para as primeiras. */
export function dividirIgual(total: Centavos, partes: number): Centavos[] {
  if (!Number.isInteger(partes) || partes < 1) throw new RangeError("Número de partes inválido.");
  const base = Math.floor(total / partes);
  const sobra = total - base * partes;
  return Array.from({ length: partes }, (_v, i) => base + (i < sobra ? 1 : 0));
}

/** Proporcional aos pesos; a sobra vai para os maiores pesos (empate: o primeiro). */
export function ratear(total: Centavos, pesos: Centavos[]): Centavos[] {
  if (pesos.length === 0) return [];
  const soma = pesos.reduce((a, b) => a + b, 0);
  if (soma === 0) return pesos.map((_p, i) => (i === 0 ? total : 0));
  const partes = pesos.map((p) => Math.floor((total * p) / soma));
  let sobra = total - partes.reduce((a, b) => a + b, 0);
  const ordem = pesos.map((peso, indice) => ({ peso, indice })).sort((a, b) => b.peso - a.peso || a.indice - b.indice);
  for (let i = 0; sobra > 0; i = (i + 1) % ordem.length, sobra -= 1) partes[ordem[i].indice] += 1;
  return partes;
}

export type Situacao = { pago: Centavos; restante: Centavos; troco: Centavos; erro: string | null };

/** Só dinheiro gera troco; cartão, Pix ou vale acima do total é erro de digitação. */
export function situacaoDoPagamento(total: Centavos, pagamentos: Array<{ forma: string; valor: string }>): Situacao {
  const pago = pagamentos.reduce((s, p) => s + centavos(p.valor), 0);
  const emDinheiro = pagamentos.filter((p) => p.forma === "DINHEIRO").reduce((s, p) => s + centavos(p.valor), 0);
  const excesso = pago - total;
  if (excesso <= 0) return { pago, restante: -excesso, troco: 0, erro: null };
  if (excesso > emDinheiro) return { pago, restante: 0, troco: 0, erro: "O valor em cartão, Pix ou vale passa do total. Só dinheiro gera troco." };
  return { pago, restante: 0, troco: excesso, erro: null };
}
