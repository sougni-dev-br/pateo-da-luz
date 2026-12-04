import { arredondar } from "./cmv-metas.logic.js";

// Fase 3 da tela de Metas: as compras mudaram porque o preço mudou ou porque se comprou mais (ou menos)?
// Por produto, com o preço médio de cada trecho (valor ÷ quantidade):
//   efeito preço      = (preço atual − preço anterior) × quantidade atual
//   efeito quantidade = preço anterior × (quantidade atual − quantidade anterior)
// A soma dos dois é exatamente a variação do produto. O que não dá para comparar fica à parte, para que
// as partes somem a variação total das compras: itens novos, itens que saíram, produto com unidade trocada
// e produto com nota de preço fora do padrão (quase sempre a unidade errada na nota: CX lançada como KG).

/** Uma linha de nota de compra, já na unidade de comparação (a convertida, quando há conversão). */
export type LinhaDeCompra = {
  produtoId: string;
  nome: string;
  unidade: string;
  trecho: "atual" | "anterior";
  quantidade: number;
  valor: number;
};

/** Unidade de linha sem unidade na nota (vem assim do banco). */
export const SEM_UNIDADE = "?";

/** Preço de uma linha mais de 3× acima ou abaixo do preço típico do produto: a nota precisa ser conferida. */
export const FATOR_PRECO_FORA_DO_PADRAO = 3;
const LIMITE_DA_LISTA = 8;

export type ItemComparado = {
  produtoId: string;
  nome: string;
  unidade: string;
  precoAnterior: number;
  precoAtual: number;
  /** Variação do preço médio, em %. */
  variacaoPreco: number;
  quantidadeAnterior: number;
  quantidadeAtual: number;
  efeitoPreco: number;
  efeitoQuantidade: number;
};

export type ItemFora = { produtoId: string; nome: string; valorAtual: number; valorAnterior: number; motivo: string };

export type PrecoOuQuantidade = {
  comprasAtual: number;
  comprasAnterior: number;
  variacao: number;
  efeitoPreco: number;
  efeitoQuantidade: number;
  /** Produtos comprados agora e não no trecho anterior. */
  novos: { valor: number; itens: number };
  /** Produtos comprados antes e não agora (valor positivo: é o que deixou de ser gasto). */
  sairam: { valor: number; itens: number };
  /** Variação de produtos que não dá para separar (unidade trocada, nota fora do padrão, sem quantidade). */
  semSeparacao: { variacao: number; itens: ItemFora[] };
  /** Parte das compras atuais em produtos comparados (quanto a separação cobre). */
  cobertura: number | null;
  /** Os que mais subiram e mais caíram de preço, pelo efeito em R$. */
  maisSubiram: ItemComparado[];
  maisCairam: ItemComparado[];
  /** Os que mais pesaram pela quantidade (para cima). */
  maisCompraram: ItemComparado[];
};

function mediana(valores: number[]): number {
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

const soma = (linhas: LinhaDeCompra[], trecho: LinhaDeCompra["trecho"], campo: "quantidade" | "valor") =>
  linhas.filter((l) => l.trecho === trecho).reduce((a, l) => a + l[campo], 0);

type Classificado =
  | { tipo: "comparado"; item: ItemComparado; valorAtual: number }
  | { tipo: "novo" | "saiu"; valor: number }
  | { tipo: "fora"; item: ItemFora };

/** Por que um produto não pode ser separado em preço e quantidade (ou null, quando pode). */
function motivoParaNaoSeparar(linhas: LinhaDeCompra[]): string | null {
  if (linhas.some((l) => l.unidade === SEM_UNIDADE)) return "nota sem unidade";
  if (new Set(linhas.map((l) => l.unidade)).size > 1) return "unidade diferente entre as notas";
  if (linhas.some((l) => l.quantidade < 0 || l.valor < 0)) return "devolução ou valor negativo na nota";
  if (linhas.some((l) => l.quantidade === 0)) return "nota sem quantidade";
  if (linhas.some((l) => l.valor === 0)) return "item sem valor na nota (bonificação?)";
  // Cada nota contra as OUTRAS notas do produto: com só duas (uma em cada trecho), a mediana de todas seria a
  // média das duas e uma caixa lançada como quilo passaria. Assim, com duas notas, basta uma ser 3× a outra.
  const precos = linhas.map((l) => l.valor / l.quantidade);
  const fora = precos.some((preco, i) => {
    const r = preco / mediana(precos.filter((_, j) => j !== i));
    return r > FATOR_PRECO_FORA_DO_PADRAO || r < 1 / FATOR_PRECO_FORA_DO_PADRAO;
  });
  return fora ? "preço de alguma nota fora do padrão (conferir a unidade)" : null;
}

function classificar(linhas: LinhaDeCompra[]): Classificado {
  const [{ produtoId, nome }] = linhas;
  const valorAtual = soma(linhas, "atual", "valor");
  const valorAnterior = soma(linhas, "anterior", "valor");
  const temAtual = linhas.some((l) => l.trecho === "atual");
  const temAnterior = linhas.some((l) => l.trecho === "anterior");
  if (!temAnterior) return { tipo: "novo", valor: valorAtual };
  if (!temAtual) return { tipo: "saiu", valor: valorAnterior };
  const motivo = motivoParaNaoSeparar(linhas);
  if (motivo) return { tipo: "fora", item: { produtoId, nome, valorAtual: arredondar(valorAtual), valorAnterior: arredondar(valorAnterior), motivo } };

  const quantidadeAtual = soma(linhas, "atual", "quantidade");
  const quantidadeAnterior = soma(linhas, "anterior", "quantidade");
  const precoAtual = valorAtual / quantidadeAtual;
  const precoAnterior = valorAnterior / quantidadeAnterior;
  const efeitoPreco = (precoAtual - precoAnterior) * quantidadeAtual;
  return {
    tipo: "comparado",
    valorAtual,
    item: {
      produtoId, nome, unidade: linhas[0].unidade,
      precoAnterior: arredondar(precoAnterior),
      precoAtual: arredondar(precoAtual),
      variacaoPreco: arredondar(((precoAtual - precoAnterior) / precoAnterior) * 100),
      quantidadeAnterior: arredondar(quantidadeAnterior),
      quantidadeAtual: arredondar(quantidadeAtual),
      efeitoPreco: arredondar(efeitoPreco),
      // Pelo resto (já arredondado), para os dois efeitos somarem exatamente a variação do produto.
      efeitoQuantidade: arredondar(arredondar(valorAtual - valorAnterior) - arredondar(efeitoPreco)),
    },
  };
}

const porNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, "pt-BR");

export function separarPrecoEQuantidade(linhas: LinhaDeCompra[]): PrecoOuQuantidade {
  const porProduto = new Map<string, LinhaDeCompra[]>();
  for (const l of linhas) porProduto.set(l.produtoId, [...(porProduto.get(l.produtoId) ?? []), l]);
  const classificados = [...porProduto.values()].map(classificar);

  const comparados = classificados.flatMap((c) => (c.tipo === "comparado" ? [c.item] : []));
  const comprasComparadas = classificados.reduce((a, c) => a + (c.tipo === "comparado" ? c.valorAtual : 0), 0);
  const fora = classificados.flatMap((c) => (c.tipo === "fora" ? [c.item] : []));
  const valores = (tipo: "novo" | "saiu") => classificados.flatMap((c) => (c.tipo === tipo ? [c.valor] : []));
  const novos = valores("novo");
  const sairam = valores("saiu");

  const comprasAtual = soma(linhas, "atual", "valor");
  const comprasAnterior = soma(linhas, "anterior", "valor");
  const somaDe = (v: number[]) => arredondar(v.reduce((a, x) => a + x, 0));
  // Dos totais já arredondados: "antes + variação = agora" fecha ao centavo na tela.
  const variacao = arredondar(arredondar(comprasAtual) - arredondar(comprasAnterior));
  const efeitoPreco = somaDe(comparados.map((i) => i.efeitoPreco));
  const novosValor = somaDe(novos);
  const sairamValor = somaDe(sairam);
  const semSeparacaoVariacao = somaDe(fora.map((i) => i.valorAtual - i.valorAnterior));

  return {
    comprasAtual: arredondar(comprasAtual),
    comprasAnterior: arredondar(comprasAnterior),
    variacao,
    efeitoPreco,
    // Fecha pelo resto: a ponte da tela soma ao centavo (os arredondamentos de cada parte não sobram).
    efeitoQuantidade: arredondar(variacao - efeitoPreco - novosValor + sairamValor - semSeparacaoVariacao),
    novos: { valor: novosValor, itens: novos.length },
    sairam: { valor: sairamValor, itens: sairam.length },
    semSeparacao: {
      variacao: semSeparacaoVariacao,
      itens: [...fora].sort((a, b) => Math.abs(b.valorAtual - b.valorAnterior) - Math.abs(a.valorAtual - a.valorAnterior) || porNome(a, b)),
    },
    cobertura: comprasAtual > 0 ? arredondar((comprasComparadas / comprasAtual) * 100) : null,
    maisSubiram: comparados.filter((i) => i.efeitoPreco > 0).sort((a, b) => b.efeitoPreco - a.efeitoPreco || porNome(a, b)).slice(0, LIMITE_DA_LISTA),
    maisCairam: comparados.filter((i) => i.efeitoPreco < 0).sort((a, b) => a.efeitoPreco - b.efeitoPreco || porNome(a, b)).slice(0, LIMITE_DA_LISTA),
    maisCompraram: comparados.filter((i) => i.efeitoQuantidade > 0).sort((a, b) => b.efeitoQuantidade - a.efeitoQuantidade || porNome(a, b)).slice(0, LIMITE_DA_LISTA),
  };
}
