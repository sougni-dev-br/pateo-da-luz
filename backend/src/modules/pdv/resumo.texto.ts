// Texto do resumo do turno e do dia, montado só com tabelas do PDV: sem Agile, sem faturamento do dia.
// Nunca leva CPF/CNPJ nem senha. O texto não é guardado: cada envio monta de novo a partir do banco.
import type { PdvFormaPagamento, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { pessoas as pessoasPorId } from "./pessoas.service.js";
import { somar, ZERO, type Dinheiro } from "../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, horaEmSaoPaulo } from "../../shared/fuso-sp.js";
import { naoEncontrado } from "./pdv.erros.js";
import { numerosDo } from "./relatorios/numeros.js";

export const NOME_DA_FORMA: Record<PdvFormaPagamento, string> = {
  DINHEIRO: "Dinheiro", CREDITO: "Crédito", DEBITO: "Débito", VALE_ALIMENTACAO: "Vale-alimentação",
  VALE_REFEICAO: "Vale-refeição", PIX_ESTATICO: "Pix", OUTRO: "Outro",
};

type Total = { qtd: number; valor: Dinheiro };

export type CaixaDoResumo = {
  nome: string; entreguePor: string | null; conferidoPor: string | null;
  esperado: Dinheiro; contado: Dinheiro; diferenca: Dinheiro; justificativa: string | null;
  conferenciaPropria?: boolean;
};

export type DadosDoTurno = {
  numero: number; dia: string; abertoEm: Date; fechadoEm: Date | null;
  vendido: Dinheiro; contas: number; porForma: Array<[PdvFormaPagamento, Dinheiro]>;
  taxaServico: Dinheiro; descontos: Total; acrescimos: Total;
  /** Itens dados pela casa nas contas fechadas; o valor não entra nos descontos. */
  cortesias: Total;
  itensCancelados: number; contasCanceladas: number; estornos: Total; sangrias: Total; suprimentos: Total;
  /** Pagamentos refeitos depois de a conta fechar, e os pedidos que o caixa já entregue deixou só anotados. */
  correcoes: { aplicadas: number; naoAplicadas: number };
  caixas: CaixaDoResumo[]; alertas: string[];
};

/** "R$ 1.234,56", sem float. Com `sinal`, positivo leva "+". */
export function reais(valor: Dinheiro, sinal = false) {
  const [inteiro, centavos] = valor.abs().toFixed(2).split(".");
  const milhar = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const prefixo = valor.isNegative() && !valor.isZero() ? "-" : sinal && !valor.isZero() ? "+" : "";
  return `${prefixo}R$ ${milhar},${centavos}`;
}

const dataBr = (dia: string) => dia.split("-").reverse().join("/");
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const total = (valores: Dinheiro[]): Total => ({ qtd: valores.length, valor: somar(ZERO, ...valores) });

async function nomes(ids: Array<string | null>) {
  const unicos = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const pessoas = await pessoasPorId(unicos);
  const mapa = new Map(pessoas.map((p) => [p.id, p.nome]));
  return (id: string | null) => (id ? mapa.get(id) ?? "Pessoa removida" : null);
}

/** Caixas com quem entregou e conferiu e os totais das contagens; o painel usa os mesmos. */
export async function caixasOnde(where: Prisma.PdvCaixaWhereInput) {
  const caixas = await prisma.pdvCaixa.findMany({
    where, orderBy: { abertoEm: "asc" },
    include: { pontoCaixa: { select: { nome: true } }, contagens: true, turno: { select: { numero: true, dataOperacional: true } } },
  });
  const nome = await nomes(caixas.flatMap((c) => [c.responsavelId, c.entreguePorId, c.conferidoPorId]));
  return caixas.map((c) => ({
    nome: c.pontoCaixa?.nome ?? `Caixa de ${nome(c.responsavelId)}`,
    status: c.status, turno: c.turno.numero, dia: diaDaColuna(c.turno.dataOperacional),
    entreguePor: nome(c.entreguePorId), conferidoPor: nome(c.conferidoPorId),
    esperado: somar(ZERO, ...c.contagens.map((x) => x.esperado)),
    contado: somar(ZERO, ...c.contagens.map((x) => x.contadoConferencia ?? x.contado)),
    diferenca: somar(ZERO, ...c.contagens.map((x) => x.diferenca)),
    // Falta numa forma e sobra em outra se anulam na soma: quem mostra a diferença mostra cada uma.
    diferencas: c.contagens.filter((x) => !x.diferenca.isZero()).map((x) => ({ forma: x.forma, diferenca: x.diferenca })),
    justificativa: c.justificativaDiferenca,
    conferenciaPropria: c.conferenciaPropria,
  }));
}

async function alertasDoTurno(turno: { id: string; abertoEm: Date; fechadoEm: Date | null; liberadoComDiaAbertoPorId: string | null; motivoLiberacao: string | null; regraDeAbertura: string; abertoPorId: string; confirmadoEm: Date | null }, caixas: CaixaDoResumo[], limite: Dinheiro) {
  const ate = turno.fechadoEm ?? new Date();
  const janela = { gte: turno.abertoEm, lte: ate };
  const [sangriasAcima, bloqueios, autoaprovacoes] = await Promise.all([
    prisma.turnoCaixaMovimento.count({ where: { turnoId: turno.id, acimaDoEsperado: true } }),
    prisma.pdvEvento.count({ where: { tipo: "SENHA_BLOQUEADA", em: janela } }),
    // Na trilha do PDV: as recusas antigas vieram do AuditLog no preenchimento, com o mesmo id (sem contar duas vezes).
    prisma.pdvAuditoria.count({ where: { acao: "PDV_AUTOAPROVACAO_RECUSADA", em: janela } }),
  ]);
  const alertas: string[] = [];
  for (const c of caixas) {
    if (c.diferenca.abs().greaterThan(limite)) alertas.push(`Diferença de ${reais(c.diferenca, true)} no ${c.nome} (limite ${reais(limite)}).`);
  }
  for (const c of caixas) {
    if (c.conferenciaPropria) alertas.push(`${c.nome} conferido pelo próprio responsável (${c.conferidoPor}).`);
  }
  if (turno.liberadoComDiaAbertoPorId) {
    const nome = await nomes([turno.liberadoComDiaAbertoPorId]);
    alertas.push(`Turno aberto com o dia anterior por bater, liberado por ${nome(turno.liberadoComDiaAbertoPorId)}: "${turno.motivoLiberacao ?? ""}".`);
  }
  if (turno.regraDeAbertura === "ATENDENTE_CONFIRMA" && !turno.confirmadoEm) {
    const nome = await nomes([turno.abertoPorId]);
    alertas.push(`Turno aberto por ${nome(turno.abertoPorId)} sem o gestor e ainda não confirmado.`);
  }
  if (sangriasAcima > 0) alertas.push(`${plural(sangriasAcima, "sangria", "sangrias")} acima do dinheiro esperado na gaveta.`);
  if (bloqueios > 0) alertas.push(`${plural(bloqueios, "bloqueio", "bloqueios")} de senha do PDV durante o turno.`);
  if (autoaprovacoes > 0) alertas.push(`${plural(autoaprovacoes, "tentativa recusada", "tentativas recusadas")} de autorizar a própria ação.`);
  return alertas;
}

export async function dadosDoTurno(turnoId: string): Promise<DadosDoTurno> {
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId } });
  if (!turno) throw naoEncontrado("Turno");
  const config = await prisma.pdvConfiguracao.findUnique({ where: { id: "unica" }, select: { limiteAlertaDiferenca: true } });
  // O pagamento trocado por uma correção fica CANCELADO, mas não é estorno: sai da conta deles e ganha linha própria.
  const correcoes = (await prisma.pdvAjusteAuditoria.findMany({ where: { turnoId, tipo: "CORRECAO_PAGAMENTO" }, select: { detalhe: true } }))
    .map((a) => (a.detalhe ?? {}) as { aplicada?: boolean; pagamentoId?: string });
  const corrigidos = correcoes.filter((c) => c.aplicada !== false);
  const [numeros, estornos, movimentos, caixas] = await Promise.all([
    numerosDo({ turnoId }),
    prisma.pdvPagamento.findMany({
      where: { status: "CANCELADO", pedido: { turnoId }, id: { notIn: corrigidos.flatMap((c) => (c.pagamentoId ? [c.pagamentoId] : [])) } },
      select: { valor: true },
    }),
    prisma.turnoCaixaMovimento.findMany({ where: { turnoId }, select: { tipo: true, valor: true } }),
    caixasOnde({ turnoId }),
  ]);
  const { vendas, cancelamentos } = numeros;
  return {
    numero: turno.numero, dia: diaDaColuna(turno.dataOperacional), abertoEm: turno.abertoEm, fechadoEm: turno.fechadoEm,
    vendido: vendas.total, contas: numeros.contas,
    porForma: numeros.formas.map((f): [PdvFormaPagamento, Dinheiro] => [f.forma, f.valor]),
    taxaServico: vendas.taxaServico,
    descontos: { qtd: vendas.descontos.contas, valor: vendas.descontos.valor },
    cortesias: { qtd: vendas.cortesias.itens, valor: vendas.cortesias.valor },
    acrescimos: { qtd: vendas.acrescimos.contas, valor: vendas.acrescimos.valor },
    itensCancelados: cancelamentos.itens.linhas + cancelamentos.perdas.linhas, contasCanceladas: cancelamentos.contas,
    estornos: total(estornos.map((e) => e.valor)),
    correcoes: { aplicadas: corrigidos.length, naoAplicadas: correcoes.length - corrigidos.length },
    sangrias: total(movimentos.filter((m) => m.tipo === "SANGRIA").map((m) => m.valor)),
    suprimentos: total(movimentos.filter((m) => m.tipo === "SUPRIMENTO").map((m) => m.valor)),
    caixas,
    alertas: await alertasDoTurno(turno, caixas, config?.limiteAlertaDiferenca ?? ZERO),
  };
}

function linhasDeVenda(d: Pick<DadosDoTurno, "vendido" | "contas" | "porForma" | "taxaServico" | "descontos" | "acrescimos" | "cortesias" | "itensCancelados" | "contasCanceladas" | "estornos" | "correcoes" | "sangrias" | "suprimentos">) {
  return [
    `Vendas: ${reais(d.vendido)} em ${plural(d.contas, "conta", "contas")}`,
    ...d.porForma.map(([forma, valor]) => `• ${NOME_DA_FORMA[forma]}: ${reais(valor)}`),
    `Taxa de serviço: ${reais(d.taxaServico)} · Descontos: ${reais(d.descontos.valor)} (${d.descontos.qtd}) · Acréscimos: ${reais(d.acrescimos.valor)} (${d.acrescimos.qtd})`,
    ...(d.cortesias.qtd ? [`Cortesias: ${reais(d.cortesias.valor)} (${plural(d.cortesias.qtd, "item", "itens")})`] : []),
    `Cancelados: ${plural(d.itensCancelados, "item", "itens")} e ${plural(d.contasCanceladas, "conta", "contas")} · Estornos: ${d.estornos.qtd} (${reais(d.estornos.valor)})`,
    ...(d.correcoes.aplicadas || d.correcoes.naoAplicadas
      ? [`Pagamentos corrigidos depois de fechar: ${d.correcoes.aplicadas}${d.correcoes.naoAplicadas ? ` · não aplicados (caixa entregue): ${d.correcoes.naoAplicadas}` : ""}`]
      : []),
    `Sangrias: ${reais(d.sangrias.valor)} (${d.sangrias.qtd}) · Suprimentos: ${reais(d.suprimentos.valor)} (${d.suprimentos.qtd})`,
  ];
}

function linhasDeAlerta(alertas: string[]) {
  return alertas.length ? ["", "*Alertas*", ...alertas.map((a) => `• ${a}`)] : ["", "Sem alertas."];
}

export function textoDoTurno(d: DadosDoTurno) {
  const titulo = `PDV · ${d.numero}º turno de ${dataBr(d.dia)}`;
  const linhas = [
    `*${titulo}*`,
    `Aberto ${horaEmSaoPaulo(d.abertoEm)}${d.fechadoEm ? ` · fechado ${horaEmSaoPaulo(d.fechadoEm)}` : ""}`,
    ...linhasDeVenda(d),
    "", "*Caixas*",
    ...(d.caixas.length ? d.caixas.map((c) => [
      `• ${c.nome}: esperado ${reais(c.esperado)}, contado ${reais(c.contado)}, diferença ${reais(c.diferenca, true)}`,
      `  entregou ${c.entreguePor ?? "—"}, conferiu ${c.conferidoPor ?? "—"}${c.justificativa ? ` · justificativa: "${c.justificativa}"` : ""}`,
    ].join("\n")) : ["Nenhum caixa aberto."]),
    ...linhasDeAlerta(d.alertas),
  ];
  return { titulo, texto: linhas.join("\n") };
}

const somarTotais = (a: Total, b: Total): Total => ({ qtd: a.qtd + b.qtd, valor: a.valor.plus(b.valor) });

export async function dadosDoDia(dia: string) {
  const turnos = await prisma.turnoCaixa.findMany({ where: { dataOperacional: dataDaColuna(dia) }, orderBy: { numero: "asc" }, select: { id: true } });
  return Promise.all(turnos.map((t) => dadosDoTurno(t.id)));
}

export function textoDoDia(dia: string, turnos: DadosDoTurno[]) {
  const titulo = `PDV · Resumo do dia ${dataBr(dia)}`;
  const vazio: Total = { qtd: 0, valor: ZERO };
  const formas = new Map<PdvFormaPagamento, Dinheiro>();
  for (const [forma, valor] of turnos.flatMap((t) => t.porForma)) formas.set(forma, (formas.get(forma) ?? ZERO).plus(valor));
  const soma = {
    vendido: somar(ZERO, ...turnos.map((t) => t.vendido)), contas: turnos.reduce((n, t) => n + t.contas, 0),
    porForma: [...formas].sort((a, b) => b[1].comparedTo(a[1])),
    taxaServico: somar(ZERO, ...turnos.map((t) => t.taxaServico)),
    descontos: turnos.map((t) => t.descontos).reduce(somarTotais, vazio),
    cortesias: turnos.map((t) => t.cortesias).reduce(somarTotais, vazio),
    acrescimos: turnos.map((t) => t.acrescimos).reduce(somarTotais, vazio),
    itensCancelados: turnos.reduce((n, t) => n + t.itensCancelados, 0), contasCanceladas: turnos.reduce((n, t) => n + t.contasCanceladas, 0),
    estornos: turnos.map((t) => t.estornos).reduce(somarTotais, vazio),
    correcoes: {
      aplicadas: turnos.reduce((n, t) => n + t.correcoes.aplicadas, 0),
      naoAplicadas: turnos.reduce((n, t) => n + t.correcoes.naoAplicadas, 0),
    },
    sangrias: turnos.map((t) => t.sangrias).reduce(somarTotais, vazio),
    suprimentos: turnos.map((t) => t.suprimentos).reduce(somarTotais, vazio),
  };
  const diferenca = (t: DadosDoTurno) => somar(ZERO, ...t.caixas.map((c) => c.diferenca));
  const linhas = [
    `*${titulo}*`,
    ...linhasDeVenda(soma),
    "", "*Turnos*",
    ...turnos.map((t) => `• ${t.numero}º turno: ${reais(t.vendido)} · diferença dos caixas ${reais(diferenca(t), true)}`),
    `Diferença total dos caixas: ${reais(somar(ZERO, ...turnos.map(diferenca)), true)}`,
    ...linhasDeAlerta(turnos.flatMap((t) => t.alertas.map((a) => `${t.numero}º turno: ${a}`))),
  ];
  return { titulo, texto: linhas.join("\n") };
}
