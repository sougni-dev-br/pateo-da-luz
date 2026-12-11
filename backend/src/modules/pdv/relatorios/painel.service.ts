// O painel do dia (docs/pdv/PLANO_RELATORIOS.md §4 e §5): os números do cálculo único, em texto, com o que a pessoa
// pode ver. Com caixa aberto, quem não confere caixa não recebe valor de venda: daria o esperado a quem vai contar.
import { comoTexto, somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import { prisma } from "../../../config/database.js";
import { diaDaColuna, diaEmSaoPaulo } from "../../../shared/fuso-sp.js";
import type { Autor } from "../pdv.erros.js";
import { temPermissao } from "../pessoas.service.js";
import { caixasOnde } from "../resumo.texto.js";
import { numerosDo, turnosDoRecorte, type Numeros, type Soma, type TipoDeConta } from "./numeros.js";
import { produtosDo, quaseNaoVendidos, type ProdutoVendido } from "./produtos.js";

export type FiltroDoPainel = { de?: string; ate?: string; turno?: number; tipo?: TipoDeConta };

const soma = (s: Soma) => ({ linhas: s.linhas, unidades: s.unidades.toString(), valor: comoTexto(s.valor) });
const valorEContas = (v: { valor: Dinheiro; contas: number }) => ({ valor: comoTexto(v.valor), contas: v.contas });

function emTexto(n: Numeros, ocultar: boolean) {
  // O que revela quanto se vendeu. Descontos, cortesias e cancelamentos continuam à vista.
  const venda = (valor: Dinheiro | null) => (ocultar || valor === null ? null : comoTexto(valor));
  return {
    vendas: {
      bruto: venda(n.vendas.bruto), liquido: venda(n.vendas.liquido), taxaServico: venda(n.vendas.taxaServico), total: venda(n.vendas.total),
      descontos: valorEContas(n.vendas.descontos), acrescimos: valorEContas(n.vendas.acrescimos),
      cortesias: { valor: comoTexto(n.vendas.cortesias.valor), itens: n.vendas.cortesias.itens },
      taxaRemovida: { valor: venda(n.vendas.taxaRemovida.valor), contas: n.vendas.taxaRemovida.contas },
    },
    contas: n.contas, clientes: n.clientes, clientesInformados: n.clientesInformados,
    ticketConta: venda(n.ticketConta), ticketCliente: venda(n.ticketCliente),
    cancelamentos: {
      itens: soma(n.cancelamentos.itens), perdas: soma(n.cancelamentos.perdas),
      contasPagas: { contas: n.cancelamentos.contasPagas.contas, ...soma(n.cancelamentos.contasPagas) },
      valor: comoTexto(n.cancelamentos.valor), contas: n.cancelamentos.contas,
    },
    formas: ocultar ? [] : n.formas.map((f) => ({ forma: f.forma, valor: comoTexto(f.valor) })),
    setores: n.setores.map((s) => ({ setor: s.setor, unidades: s.unidades.toString(), valor: venda(s.valor) })),
    emAberto: { ...n.emAberto, valor: venda(n.emAberto.valor) },
  };
}

/** Diferença dos caixas entregues; a do caixa aberto ainda não foi contada. */
async function diferencaDeCaixa(filtro: FiltroDoPainel & { de: string; ate: string }) {
  const caixas = await caixasOnde({ turno: turnosDoRecorte(filtro) });
  const entregues = caixas.filter((c) => c.status !== "ABERTO");
  return {
    total: comoTexto(somar(ZERO, ...entregues.map((c) => c.diferenca))),
    naoContados: caixas.length - entregues.length,
    caixas: caixas.map((c) => ({
      nome: c.nome, turno: c.turno, dia: c.dia,
      diferenca: c.status === "ABERTO" ? null : comoTexto(c.diferenca),
      formas: c.status === "ABERTO" ? [] : c.diferencas.map((d) => ({ forma: d.forma, diferenca: comoTexto(d.diferenca) })),
      justificativa: c.justificativa,
    })),
  };
}

/** O que a barra do painel mostra: quem só vê relatórios não tem a rota do estado do caixa. */
async function cabecalho() {
  const [emitente, turno] = await Promise.all([
    prisma.fiscalEmitente.findUnique({ where: { id: "unico" }, select: { nomeFantasia: true, razaoSocial: true } }),
    prisma.turnoCaixa.findFirst({ where: { status: "ABERTO" }, select: { numero: true, dataOperacional: true } }),
  ]);
  return {
    hoje: diaEmSaoPaulo(),
    loja: emitente ? emitente.nomeFantasia || emitente.razaoSocial : null,
    turnoAberto: turno && { numero: turno.numero, dia: diaDaColuna(turno.dataOperacional) },
  };
}

function incluiAgora(turno: { numero: number; dia: string } | null, r: FiltroDoPainel & { de: string; ate: string }) {
  return turno !== null && r.de <= turno.dia && turno.dia <= r.ate && (!r.turno || r.turno === turno.numero);
}

/** Com caixa aberto no recorte, só quem confere caixa recebe valor de venda. */
export async function caixaAbertoQueEsconde(recorte: FiltroDoPainel & { de: string; ate: string }, autor: Autor) {
  const [aberto, confere] = await Promise.all([
    prisma.pdvCaixa.findFirst({
      where: { status: "ABERTO", turno: turnosDoRecorte(recorte) },
      orderBy: { turno: { dataOperacional: "asc" } }, select: { turno: { select: { dataOperacional: true } } },
    }),
    temPermissao(autor.userId, "pdv-turno", "approve"),
  ]);
  return aberto && !confere ? diaDaColuna(aberto.turno.dataOperacional) : null;
}

export const doPeriodo = (r: FiltroDoPainel & { de: string; ate: string }) => ({ de: r.de, ate: r.ate, turno: r.turno ?? null, tipo: r.tipo ?? null });

/** Sem datas, os relatórios abrem no mês até o dia do movimento. */
export async function periodoDoRelatorio(filtro: FiltroDoPainel) {
  const topo = await cabecalho();
  const referencia = topo.turnoAberto?.dia ?? topo.hoje;
  const de = filtro.de ?? `${referencia.slice(0, 8)}01`;
  return { topo, referencia, recorte: { ...filtro, de, ate: filtro.ate ?? filtro.de ?? referencia } };
}

/** Tela de Vendas (§4). */
export async function relatorioDeVendas(filtro: FiltroDoPainel, autor: Autor) {
  const { topo, recorte } = await periodoDoRelatorio(filtro);
  const [numeros, caixaAbertoDesde] = await Promise.all([numerosDo(recorte), caixaAbertoQueEsconde(recorte, autor)]);
  const valoresOcultos = caixaAbertoDesde !== null;
  const { setores: _setores, emAberto: _emAberto, ...comum } = emTexto(numeros, valoresOcultos);
  const serie = <P extends { liquido: Dinheiro }>(pontos: P[]) => pontos.map((p) => ({ ...p, liquido: valoresOcultos ? null : comoTexto(p.liquido) }));
  return {
    periodo: doPeriodo(recorte),
    ...topo,
    valoresOcultos,
    caixaAbertoDesde,
    ...comum,
    porDia: serie(numeros.series.porDia),
    porDiaDaSemana: serie(numeros.series.porDiaDaSemana),
    porHora: serie(numeros.series.porHora),
  };
}

/** Tela de Produtos (§4). Com os valores escondidos, as quantidades continuam e a ordem passa a ser por elas. */
export async function relatorioDeProdutos(filtro: FiltroDoPainel, autor: Autor) {
  const { topo, referencia, recorte } = await periodoDoRelatorio(filtro);
  const [vendido, parados, caixaAbertoDesde] = await Promise.all([produtosDo(recorte), quaseNaoVendidos(referencia), caixaAbertoQueEsconde(recorte, autor)]);
  const ocultar = caixaAbertoDesde !== null;
  const venda = (valor: Dinheiro) => (ocultar ? null : comoTexto(valor));
  const parte = (valor: Dinheiro) => (ocultar || vendido.total.isZero() ? null : valor.div(vendido.total).toDecimalPlaces(4).toNumber());
  const ordenar = <P extends { nome: string; valor: Dinheiro; quantidade?: Dinheiro }>(lista: P[]) =>
    [...lista].sort((a, b) => ((ocultar ? b.quantidade?.comparedTo(a.quantidade!) : b.valor.comparedTo(a.valor)) || a.nome.localeCompare(b.nome, "pt-BR")));
  const emTextoDoProduto = (p: ProdutoVendido) => ({ id: p.id, nome: p.nome, unidade: p.unidade, quantidade: p.quantidade.toString(), valor: venda(p.valor), parte: parte(p.valor) });
  return {
    periodo: doPeriodo(recorte),
    ...topo,
    valoresOcultos: ocultar,
    caixaAbertoDesde,
    total: venda(vendido.total),
    produtos: ordenar(vendido.produtos).map((p) => ({ ...emTextoDoProduto(p), grupo: p.grupo })),
    // Escondidos os valores, a ordem dos grupos é a do nome: a do valor diria qual vendeu mais.
    grupos: [...vendido.grupos]
      .sort((a, b) => (ocultar ? 0 : b.valor.comparedTo(a.valor)) || a.nome.localeCompare(b.nome, "pt-BR"))
      .map((g) => ({ id: g.id, nome: g.nome, valor: venda(g.valor), parte: parte(g.valor), produtos: ordenar(g.produtos).map(emTextoDoProduto) })),
    quaseNaoVendem: { desde: parados.desde, produtos: parados.produtos.map((p) => ({ ...p, quantidade: p.quantidade.toString() })) },
  };
}

export async function painel(filtro: FiltroDoPainel, autor: Autor) {
  const topo = await cabecalho();
  // Sem data, o dia do turno aberto: depois da meia-noite o movimento ainda é o dele.
  const de = filtro.de ?? topo.turnoAberto?.dia ?? topo.hoje;
  const recorte = { ...filtro, de, ate: filtro.ate ?? de };
  const [numeros, esconde, detalha] = await Promise.all([
    numerosDo(recorte),
    caixaAbertoQueEsconde(recorte, autor),
    temPermissao(autor.userId, "pdv-relatorios", "approve"),
  ]);
  const valoresOcultos = esconde !== null;
  return {
    periodo: doPeriodo(recorte),
    ...topo,
    valoresOcultos,
    ...emTexto(numeros, valoresOcultos),
    // "Agora" só existe para o turno aberto: noutro dia ou turno, um zero enganaria.
    ...(incluiAgora(topo.turnoAberto, recorte) ? {} : { emAberto: null }),
    diferencaDeCaixa: detalha ? await diferencaDeCaixa(recorte) : null,
  };
}
