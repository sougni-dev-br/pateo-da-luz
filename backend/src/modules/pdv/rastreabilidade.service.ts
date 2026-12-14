// Rastreabilidade: o que aconteceu, quando, quem fez e de qual terminal. Só leitura da trilha (PdvEvento).
// Detalhe de caixa (valores de sangria, contagem, esperado) só para quem confere: com caixa aberto daria para
// estimar o esperado da gaveta.
import type { PdvEventoTipo, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { pessoas as pessoasPorId } from "./pessoas.service.js";
import { dinheiro } from "../../shared/dinheiro.js";
import { horaEmSaoPaulo } from "../../shared/fuso-sp.js";
import { invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import { NOME_DA_FORMA, reais } from "./resumo.texto.js";
import { temPermissao } from "./senha.service.js";

const CANAL_LEGIVEL: Record<string, string> = { AVISO: "aviso no ERP", WHATSAPP: "WhatsApp", EMAIL: "e-mail" };
const STATUS_LEGIVEL: Record<string, string> = { ENVIADO: "enviado", SIMULADO: "simulado", FALHOU: "falhou", PULADO: "pulado" };

export const ROTULO_DO_EVENTO: Record<PdvEventoTipo, string> = {
  CONTA_ABERTA: "abriu a conta", CONTA_REFEITA: "refez a conta", ITEM_LANCADO: "lançou", OBSERVACAO: "alterou a observação", PESSOAS: "alterou o nº de pessoas",
  ENVIO_PRODUCAO: "enviou para a produção", PRE_CONTA: "imprimiu a pré-conta", CONTA_PEDIDA: "pediu a conta",
  TRANSFERENCIA_ITEM: "transferiu item", TRANSFERENCIA_MESA: "transferiu de mesa", JUNCAO: "juntou contas", DESCONTO: "deu desconto", CORTESIA: "marcou cortesia", CORRECAO_PAGAMENTO: "corrigiu pagamento",
  ACRESCIMO: "lançou acréscimo", TAXA_SERVICO: "alterou a taxa de serviço", CONSUMIDOR: "informou CPF/CNPJ", CANCELAMENTO_ITEM: "cancelou item",
  CANCELAMENTO_PEDIDO: "cancelou a conta", PAGAMENTO: "recebeu", ESTORNO_PAGAMENTO: "estornou pagamento", CONTA_FECHADA: "fechou a conta",
  TURNO_ABERTO: "abriu o turno", TURNO_FECHADO: "fechou o turno", SANGRIA: "fez sangria", SUPRIMENTO: "fez suprimento",
  SESSAO_ABERTA: "entrou no terminal", SESSAO_ENCERRADA: "saiu do terminal", PAREAMENTO_GERADO: "gerou código de pareamento",
  PAREAMENTO_FALHOU: "pareamento com código errado", APARELHO_PAREADO: "pareou aparelho", APARELHO_REVOGADO: "revogou aparelho",
  IDENTIFICACAO: "se identificou", IDENTIFICACAO_ENCERRADA: "saiu da identificação", SENHA_DEFINIDA: "definiu a senha do PDV",
  SENHA_FALHOU: "errou a senha do PDV", SENHA_BLOQUEADA: "teve a senha bloqueada", SENHA_LIBERADA: "teve a senha liberada",
  SENHA_ZERADA: "teve a senha zerada", CAIXA_ABERTO: "abriu o caixa", CAIXA_ENTREGUE: "entregou o caixa", CAIXA_CONFERIDO: "conferiu o caixa",
  VENDAS_ENCERRADAS: "encerrou as vendas", DIA_ANTERIOR_LIBERADO: "abriu com o dia anterior liberado", RESUMO_ENVIADO: "resumo enviado",
  CONTA_AGUARDANDO_NOTA: "fechou a conta (aguardando a nota)", NOTA_AUTORIZADA: "nota fiscal autorizada", NOTA_REJEITADA: "nota fiscal recusada", NOTA_CANCELADA: "nota fiscal cancelada (conta cancelada)", NOTA_CONTINGENCIA: "nota fiscal emitida em contingência (a transmitir)",
  PESSOA_CRIADA: "cadastrou pessoa", PESSOA_ALTERADA: "alterou pessoa", PESSOA_DESLIGADA: "desligou pessoa", PESSOA_RELIGADA: "religou pessoa",
  PAPEL_ALTERADO: "alterou papel", CODIGO_SENHA_GERADO: "gerou código de senha", CODIGO_SENHA_USADO: "cadastrou a senha com código",
  CODIGO_SENHA_FALHOU: "código de senha errado",
  CONTA_DIVIDIDA: "dividiu a conta", DIVISAO_DESFEITA: "desfez a divisão", DIVISAO_REFEITA: "refez a divisão", PARTE_FECHADA: "fechou uma parte da conta",
};

const EVENTOS_DE_CAIXA = new Set<PdvEventoTipo>(["SANGRIA", "SUPRIMENTO", "CAIXA_ABERTO", "CAIXA_ENTREGUE", "CAIXA_CONFERIDO", "TURNO_FECHADO", "TURNO_ABERTO"]);

type Objeto = Record<string, unknown>;
const objeto = (valor: Prisma.JsonValue | null): Objeto => (valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Objeto) : {});
const texto = (valor: unknown) => (typeof valor === "string" || typeof valor === "number" ? String(valor) : "");
const valorEmReais = (valor: unknown) => {
  const t = texto(valor);
  return /^-?\d+(\.\d+)?$/.test(t) ? reais(dinheiro(t)) : "";
};

type EventoLinha = Prisma.PdvEventoGetPayload<object>;

/** Uma linha legível do que o evento fez. Nunca CPF/CNPJ (a trilha guarda só os dois últimos dígitos) nem senha. */
export function detalheDoEvento(e: EventoLinha, podeVerCaixa: boolean, naTrilha = false) {
  if (EVENTOS_DE_CAIXA.has(e.tipo) && !podeVerCaixa) return "";
  // Na trilha, a soma dos recebimentos estimaria o esperado da gaveta; na conta, os valores já estão no próprio pedido.
  if (naTrilha && !podeVerCaixa && (e.tipo === "PAGAMENTO" || e.tipo === "ESTORNO_PAGAMENTO" || e.tipo === "CORRECAO_PAGAMENTO")) return "";
  const d = objeto(e.depois);
  const motivo = e.motivo ? ` · ${e.motivo}` : "";
  switch (e.tipo) {
    case "ITEM_LANCADO": {
      const qtd = Number(texto(d.quantidade) || "1");
      return `${Number.isInteger(qtd) ? qtd : texto(d.quantidade)}× ${texto(d.descricao)}${d.observacao ? ` (${texto(d.observacao)})` : ""}`;
    }
    case "PAGAMENTO": return `${NOME_DA_FORMA[texto(d.forma) as keyof typeof NOME_DA_FORMA] ?? texto(d.forma)} ${valorEmReais(d.valor)}`;
    case "DESCONTO": case "CORTESIA": case "ACRESCIMO": case "SANGRIA": case "SUPRIMENTO": return `${valorEmReais(d.valor)}${motivo}`;
    case "CORRECAO_PAGAMENTO": {
      const c = objeto(d.detalhe as Prisma.JsonValue);
      const forma = (lado: unknown) => NOME_DA_FORMA[texto(objeto(lado as Prisma.JsonValue).forma) as keyof typeof NOME_DA_FORMA] ?? "";
      const troca = `${forma(c.de)} → ${forma(c.para)} ${valorEmReais(d.valor)}`;
      return `${c.aplicada === false ? "não aplicada (caixa entregue): " : ""}${troca}${motivo}`;
    }
    case "CONTA_ABERTA": return d.refazCupom ? `refaz o cupom ${texto(d.refazCupom)}` : e.motivo ?? "";
    case "CONTA_REFEITA": return d.cartao ? `${d.mesa ? `na mesa ${texto(d.mesa)}, ` : ""}na comanda ${texto(d.cartao)}` : d.mesa ? `na mesa ${texto(d.mesa)}` : `no balcão ${texto(d.comanda)}`;
    case "CONSUMIDOR": return d.tipo ? `${texto(d.tipo)} final ${texto(d.final)}` : "removido";
    case "RESUMO_ENVIADO": return `${texto(d.resumo) === "DIA" ? "do dia" : "do turno"} · ${CANAL_LEGIVEL[texto(d.canal)] ?? "sem canal"} · ${texto(d.destinatario) || "ninguém cadastrado"} · ${STATUS_LEGIVEL[texto(d.status)] ?? texto(d.status)}${motivo}`;
    case "CAIXA_CONFERIDO": return `diferença ${valorEmReais(d.diferencaTotal)}${motivo}`;
    case "TURNO_FECHADO": return `diferença total ${valorEmReais(d.diferencaTotal)}`;
    case "CAIXA_ABERTO": return `fundo de troco ${valorEmReais(d.fundoTroco)}`;
    default: return e.motivo ?? "";
  }
}

async function mapaDeNomes(eventos: EventoLinha[]) {
  const pessoasIds = [...new Set(eventos.flatMap((e) => [e.operadorId, e.supervisorId]).filter((id): id is string => Boolean(id)))];
  const terminaisIds = [...new Set(eventos.map((e) => e.terminalId).filter((id): id is string => Boolean(id)))];
  const [pessoas, terminais] = await Promise.all([
    pessoasPorId(pessoasIds),
    prisma.pdvTerminal.findMany({ where: { id: { in: terminaisIds } }, select: { id: true, nome: true } }),
  ]);
  const p = new Map(pessoas.map((x) => [x.id, x.nome]));
  const t = new Map(terminais.map((x) => [x.id, x.nome]));
  return {
    pessoa: (id: string | null) => (id ? p.get(id) ?? "Pessoa removida" : null),
    terminal: (id: string | null) => (id ? t.get(id) ?? "Terminal removido" : null),
  };
}

async function serializar(eventos: EventoLinha[], autor: Autor, naTrilha = true) {
  const [nomes, podeVerCaixa] = await Promise.all([mapaDeNomes(eventos), temPermissao(autor.userId, "pdv-turno", "approve")]);
  return eventos.map((e) => ({
    id: e.id, em: e.em, hora: horaEmSaoPaulo(e.em), tipo: e.tipo, acao: ROTULO_DO_EVENTO[e.tipo], detalhe: detalheDoEvento(e, podeVerCaixa, naTrilha),
    operador: nomes.pessoa(e.operadorId), supervisor: nomes.pessoa(e.supervisorId), terminal: nomes.terminal(e.terminalId),
    forma: e.forma, turnoId: e.turnoId, caixaId: e.caixaId, pedidoId: e.pedidoId,
  }));
}

/** Aba "Histórico" da conta: tudo que aconteceu nela, em ordem. */
export async function historicoDaConta(pedidoId: string, autor: Autor) {
  if (!(await prisma.pdvPedido.count({ where: { id: pedidoId } }))) throw naoEncontrado("Pedido");
  const eventos = await prisma.pdvEvento.findMany({ where: { pedidoId }, orderBy: [{ em: "asc" }, { id: "asc" }], take: 1000 });
  return serializar(eventos, autor, false);
}

export type FiltroDaTrilha = {
  dia?: string; turnoId?: string; caixaId?: string; operadorId?: string; terminalId?: string; pedidoId?: string; tipo?: PdvEventoTipo;
};

// O Brasil não tem horário de verão desde 2019: o dia de São Paulo é UTC-3 inteiro.
const inicioDoDia = (dia: string) => new Date(`${dia}T00:00:00-03:00`);

function filtro(f: FiltroDaTrilha): Prisma.PdvEventoWhereInput {
  if (!f.dia && !f.turnoId && !f.pedidoId) throw invalido("Escolha o dia, o turno ou a conta.");
  const fim = f.dia ? new Date(inicioDoDia(f.dia).getTime() + 24 * 3600 * 1000) : null;
  return {
    // Com turno ou conta escolhidos, o dia civil não corta o que passou da meia-noite.
    ...(f.dia && !f.turnoId && !f.pedidoId ? { em: { gte: inicioDoDia(f.dia), lt: fim! } } : {}),
    ...(f.turnoId ? { turnoId: f.turnoId } : {}),
    ...(f.caixaId ? { caixaId: f.caixaId } : {}),
    ...(f.operadorId ? { operadorId: f.operadorId } : {}),
    ...(f.terminalId ? { terminalId: f.terminalId } : {}),
    ...(f.pedidoId ? { pedidoId: f.pedidoId } : {}),
    ...(f.tipo ? { tipo: f.tipo } : {}),
  };
}

export async function consultarTrilha(f: FiltroDaTrilha & { cursor?: string; limite: number }, autor: Autor) {
  const eventos = await prisma.pdvEvento.findMany({
    where: filtro(f), orderBy: [{ em: "asc" }, { id: "asc" }], take: f.limite + 1,
    ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}),
  });
  const pagina = eventos.slice(0, f.limite);
  return { eventos: await serializar(pagina, autor), proximo: eventos.length > f.limite ? pagina[pagina.length - 1].id : null };
}

export const LIMITE_DO_CSV = 10_000;

// Célula que começa com = + - @ vira fórmula na planilha: vai com apóstrofo.
export const celula = (valor: string | null) => {
  const t = (valor ?? "").replace(/[\r\n]+/g, " ");
  const seguro = /^[=+\-@\t]/.test(t) ? `'${t}` : t;
  return /[";]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
};

export async function trilhaEmCsv(f: FiltroDaTrilha, autor: Autor) {
  const where = filtro(f);
  const total = await prisma.pdvEvento.count({ where });
  if (total > LIMITE_DO_CSV) throw invalido(`São ${total} registros: filtre mais (até ${LIMITE_DO_CSV} por arquivo).`);
  const linhas = await serializar(await prisma.pdvEvento.findMany({ where, orderBy: [{ em: "asc" }, { id: "asc" }] }), autor);
  const cabecalho = ["Data e hora", "Ação", "Detalhe", "Quem", "Supervisor", "Terminal", "Forma", "Turno", "Caixa", "Conta"];
  const dataHora = (em: Date) => `${em.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} ${horaEmSaoPaulo(em)}`;
  const corpo = linhas.map((l) => [
    dataHora(l.em), l.acao, l.detalhe, l.operador, l.supervisor, l.terminal, l.forma === "SENHA_PDV" ? "senha do PDV" : "login do ERP", l.turnoId, l.caixaId, l.pedidoId,
  ].map(celula).join(";"));
  // BOM para o Excel abrir os acentos certos.
  return `﻿${[cabecalho.join(";"), ...corpo].join("\r\n")}\r\n`;
}

/** Opções dos filtros de um dia: turnos, caixas, pessoas e terminais que aparecem na trilha. */
export async function opcoesDaTrilha(dia: string) {
  const fim = new Date(inicioDoDia(dia).getTime() + 24 * 3600 * 1000);
  const where = { em: { gte: inicioDoDia(dia), lt: fim } };
  const [operadores, terminais, turnos] = await Promise.all([
    prisma.pdvEvento.findMany({ where: { ...where, operadorId: { not: null } }, distinct: ["operadorId"], select: { operadorId: true } }),
    prisma.pdvEvento.findMany({ where: { ...where, terminalId: { not: null } }, distinct: ["terminalId"], select: { terminalId: true } }),
    prisma.turnoCaixa.findMany({ where: { dataOperacional: new Date(`${dia}T00:00:00Z`) }, orderBy: { numero: "asc" }, select: { id: true, numero: true, status: true } }),
  ]);
  const caixas = await prisma.pdvCaixa.findMany({
    where: { turnoId: { in: turnos.map((t) => t.id) } }, orderBy: { abertoEm: "asc" },
    select: { id: true, turnoId: true, responsavelId: true, pontoCaixa: { select: { nome: true } } },
  });
  const pessoasIds = [...new Set([...operadores.map((o) => o.operadorId!), ...caixas.map((c) => c.responsavelId)])];
  const [pessoas, nomesTerminais] = await Promise.all([
    pessoasPorId(pessoasIds),
    prisma.pdvTerminal.findMany({ where: { id: { in: terminais.map((t) => t.terminalId!) } }, select: { id: true, nome: true }, orderBy: { nome: "asc" } }),
  ]);
  const nome = new Map(pessoas.map((p) => [p.id, p.nome]));
  return {
    turnos,
    caixas: caixas.map((c) => ({ id: c.id, turnoId: c.turnoId, nome: c.pontoCaixa?.nome ?? `Caixa de ${nome.get(c.responsavelId) ?? "pessoa removida"}` })),
    pessoas: pessoas.filter((p) => operadores.some((o) => o.operadorId === p.id)).map((p) => ({ id: p.id, nome: p.nome })),
    terminais: nomesTerminais,
    tipos: Object.entries(ROTULO_DO_EVENTO).map(([tipo, acao]) => ({ tipo, acao })),
  };
}
