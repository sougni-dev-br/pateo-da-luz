// Texto da comanda de produção e da de cancelamento: puro (sem banco), para testar e para reimprimir igual.

export type LinhaDaComanda = { texto: string; grande?: boolean };
export type ConteudoDaComanda = { linhas: LinhaDaComanda[] };

export type ItemDaComanda = {
  quantidade: string;
  unidade: "UN" | "PESSOA" | "KG";
  descricao: string;
  modificadores: string[];
  observacao: string | null;
  /** Lugar na mesa; comandas gravadas antes não têm o campo. */
  posicao?: number | null;
  /** Ficha de quem pediu; comandas gravadas antes não têm o campo. */
  ficha?: number | null;
};

export type DadosDaComanda = {
  tipo: "PRODUCAO" | "CANCELAMENTO" | "TRANSFERENCIA";
  ambiente: string;
  mesa: number | null;
  /** Número da comanda do cliente, quando a conta é por comanda numerada. */
  cartao?: number | null;
  comanda: number;
  quem: string | null;
  em: Date;
  itens: ItemDaComanda[];
  motivo?: string | null;
  /** Transferência: de onde o item saiu (ex.: "MESA 7"). */
  de?: string | null;
};

/** 42 colunas: cabe na bobina de 80 mm na fonte normal, com folga para as térmicas de 48 colunas. */
export const COLUNAS = 42;
const TRACO = "-".repeat(COLUNAS);

const horario = (em: Date) =>
  em.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");

export function quantidadeNaComanda(quantidade: string, unidade: ItemDaComanda["unidade"]): string {
  if (unidade === "KG") return `${Number(quantidade).toFixed(3).replace(".", ",")} kg`;
  return `${Number(quantidade)} x`;
}

/** Quebra a linha longa em pedaços de até `largura`, com recuo nas continuações. */
export function quebrar(texto: string, largura = COLUNAS, recuo = ""): string[] {
  const palavras = texto.split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = "";
  for (const palavra of palavras) {
    const prefixo = linhas.length === 0 && atual === "" ? "" : recuo;
    const candidata = atual ? `${atual} ${palavra}` : `${prefixo}${palavra}`;
    if (candidata.length <= largura) { atual = candidata; continue; }
    if (atual) linhas.push(atual);
    // Palavra maior que a linha: corta.
    let resto = `${recuo}${palavra}`;
    while (resto.length > largura) { linhas.push(resto.slice(0, largura)); resto = recuo + resto.slice(largura); }
    atual = resto;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

export const ondeEsta = (mesa: number | null, comanda: number, cartao: number | null = null) =>
  mesa !== null ? (cartao !== null ? `MESA ${mesa} · COMANDA ${cartao}` : `MESA ${mesa}`) : cartao !== null ? `COMANDA ${cartao}` : `BALCAO ${comanda}`;

const TITULO = {
  PRODUCAO: { texto: "PRODUCAO" },
  CANCELAMENTO: { texto: "*** CANCELAMENTO ***", grande: true },
  TRANSFERENCIA: { texto: "*** TRANSFERENCIA ***", grande: true },
} as const;

export function montarComanda(d: DadosDaComanda): ConteudoDaComanda {
  const onde = ondeEsta(d.mesa, d.comanda, d.cartao);
  const linhas: LinhaDaComanda[] = [
    { texto: d.ambiente.toUpperCase(), grande: true },
    { ...TITULO[d.tipo] },
    ...(d.tipo === "TRANSFERENCIA" && d.de ? [{ texto: `DE ${d.de}` }, { texto: `PARA ${onde}`, grande: true }] : [{ texto: onde, grande: true }]),
    { texto: [horario(d.em), d.quem].filter(Boolean).join(" · ") },
    { texto: TRACO },
  ];
  for (const item of d.itens) {
    for (const l of quebrar(`${quantidadeNaComanda(item.quantidade, item.unidade)} ${item.descricao}`, COLUNAS, "   ")) linhas.push({ texto: l, grande: false });
    if (item.posicao) linhas.push({ texto: `    Posição ${item.posicao}` });
    if (item.ficha) linhas.push({ texto: `    Ficha ${item.ficha}` });
    for (const m of item.modificadores) for (const l of quebrar(`+ ${m}`, COLUNAS - 4, "  ")) linhas.push({ texto: `    ${l}` });
    if (item.observacao) for (const l of quebrar(`Obs: ${item.observacao}`, COLUNAS - 4, "  ")) linhas.push({ texto: `    ${l}` });
  }
  linhas.push({ texto: TRACO });
  if (d.tipo !== "PRODUCAO" && d.motivo) for (const l of quebrar(`Motivo: ${d.motivo}`)) linhas.push({ texto: l });
  return { linhas };
}

/** Versão em texto corrido (impressora simulada, conferência e testes). */
export function comoTextoSimples(c: ConteudoDaComanda, segundaVia = false): string {
  return [...(segundaVia ? ["** 2a VIA **"] : []), ...c.linhas.map((l) => l.texto)].join("\n") + "\n";
}
