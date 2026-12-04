import type { CotasDivisao, DivisaoCmv, NivelRegraDivisao, ProdutoDivisaoCmv } from "../../api/client";

export const DIVISOES: Array<{ id: DivisaoCmv; nome: string }> = [
  { id: "COZINHA", nome: "Cozinha à la carte" },
  { id: "BUFFET", nome: "Buffet" },
  { id: "PIZZARIA", nome: "Pizzaria/Forneria" },
  { id: "BAR", nome: "Bar" },
  { id: "DELIVERY", nome: "Delivery" },
];

export const NOME_NIVEL: Record<NivelRegraDivisao, string> = {
  PRODUTO: "Produto",
  SUBCATEGORIA: "Subcategoria",
  CATEGORIA: "Categoria",
  CATEGORIA_DRE: "Categoria do DRE",
};

export const cotasZeradas = (): CotasDivisao => ({ COZINHA: 0, BUFFET: 0, PIZZARIA: 0, BAR: 0, DELIVERY: 0 });

const arred2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Soma como o servidor confere: cada percentual arredondado a 2 casas antes de somar. */
export const somaDasCotas = (c: CotasDivisao) => arred2(DIVISOES.reduce((a, d) => a + arred2(c[d.id] || 0), 0));

/** "Buffet 70% · Cozinha à la carte 30%" — só as divisões com parte. */
export function descreverCotas(c: CotasDivisao): string {
  return DIVISOES.filter((d) => c[d.id] > 0)
    .map((d) => `${d.nome} ${c[d.id].toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`)
    .join(" · ");
}

export type GrupoSemDivisao = {
  chave: string;
  categoriaDre: ProdutoDivisaoCmv["categoriaDre"];
  categoria: ProdutoDivisaoCmv["categoria"];
  subcategoria: ProdutoDivisaoCmv["subcategoria"];
  compras: number;
  emPedido: number;
  produtos: ProdutoDivisaoCmv[];
};

/** Produtos sem regra, agrupados por categoria e subcategoria (onde uma regra resolve vários de uma vez), maior valor primeiro. */
export function agruparSemDivisao(produtos: ProdutoDivisaoCmv[]): GrupoSemDivisao[] {
  const grupos = new Map<string, GrupoSemDivisao>();
  for (const p of produtos) {
    if (p.regra) continue;
    const chave = `${p.categoria?.id ?? "-"}|${p.subcategoria?.id ?? "-"}`;
    const g = grupos.get(chave) ?? { chave, categoriaDre: p.categoriaDre, categoria: p.categoria, subcategoria: p.subcategoria, compras: 0, emPedido: 0, produtos: [] };
    g.compras += p.compras;
    g.emPedido += p.emPedido;
    g.produtos.push(p);
    grupos.set(chave, g);
  }
  return [...grupos.values()].sort((a, b) => b.compras + b.emPedido - (a.compras + a.emPedido));
}

/** Quantos dos produtos listados uma regra nova alcançaria (os que hoje caem num nível menos específico ou em nenhum). */
export function alcanceDaRegra(produtos: ProdutoDivisaoCmv[], nivel: NivelRegraDivisao, referenciaId: string): number {
  const ordem: NivelRegraDivisao[] = ["PRODUTO", "SUBCATEGORIA", "CATEGORIA", "CATEGORIA_DRE"];
  const dono = (p: ProdutoDivisaoCmv) =>
    nivel === "PRODUTO" ? p.productId : nivel === "SUBCATEGORIA" ? p.subcategoria?.id : nivel === "CATEGORIA" ? p.categoria?.id : p.categoriaDre?.id;
  return produtos.filter((p) => dono(p) === referenciaId && (!p.regra || ordem.indexOf(p.regra.nivel) >= ordem.indexOf(nivel))).length;
}

// Siglas que seguem em maiúscula quando o nome vira caixa normal (e qualquer palavra sem vogal, como CMV).
const SIGLAS = new Set(["DRE", "PDV", "EPI", "CLT", "VT", "PJ", "PF", "UHT"]);

/** Nome do cadastro em CAIXA ALTA vira caixa normal ("FARINHAS E AMIDOS" → "Farinhas e amidos"); o resto fica como está. */
export function nomeLegivel(nome: string): string {
  if (!/[A-ZÀ-Ý]/.test(nome) || nome !== nome.toUpperCase()) return nome;
  const palavras = nome.split(/(\s+)/).map((p) => (SIGLAS.has(p.replace(/[^A-Z]/g, "")) || (/^[A-Z]{2,}$/.test(p) && !/[AEIOU]/.test(p)) ? p : p.toLowerCase()));
  const texto = palavras.join("");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}
