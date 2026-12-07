// Envio do resumo do turno e do dia: aviso no ERP e WhatsApp (e-mail só quando houver conta no provedor, F3).
// Sempre depois da transação que fechou o turno: falha no envio nunca trava o fechamento. Cada envio fica
// registrado (PdvEnvioResumo) e na trilha; o que deu certo não se repete.
import { randomUUID } from "node:crypto";

import type { PdvCanalResumo, PdvEnvioStatus, PdvResumoTipo } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { comoTexto, arredondar } from "../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna } from "../../shared/fuso-sp.js";
import { notifyUsers } from "../avisos/notifications.service.js";
import { sendWhatsAppText } from "../notifications/whatsapp.service.js";
import { auditLog } from "../security/security-utils.js";
import { registrarEvento } from "./evento.service.js";
import { conflito, ErroDoPdv, invalido, naoEncontrado, violouUnico, type Autor } from "./pdv.erros.js";
import { dadosDoDia, dadosDoTurno, textoDoDia, textoDoTurno } from "./resumo.texto.js";
import { temPermissao } from "./senha.service.js";

type Resultado = { status: PdvEnvioStatus; erro?: string | null };
export type Remetente = (canal: PdvCanalResumo, destino: string, titulo: string, texto: string, chave: string) => Promise<Resultado>;

const ESPERA_RETENTATIVA_MS = 3_000;
const MAX_TENTATIVAS_POR_ENVIO = 2;

// O erro do provedor pode trazer o número de quem recebe: não vai para o banco nem para a tela.
const semNumeros = (texto: string) => texto.replace(/\d{8,}/g, "…").slice(0, 200);

const remetentePadrao: Remetente = async (canal, destino, titulo, texto, chave) => {
  if (canal === "AVISO") {
    const dedupeKey = `pdv-resumo:${chave}`;
    if (await prisma.notification.findUnique({ where: { dedupeKey }, select: { id: true } })) return { status: "ENVIADO" };
    const criado = await prisma.$transaction((tx) => notifyUsers(tx, {
      userIds: [destino], type: "ANNOUNCEMENT", priority: "NORMAL", title: titulo, body: texto,
      link: "/pdv/turno", moduleKey: "pdv-turno", createdById: null, dedupeKey,
    }));
    return criado ? { status: "ENVIADO" } : { status: "FALHOU", erro: "Usuário inativo ou removido." };
  }
  if (canal === "WHATSAPP") {
    // Fora de produção autorizada, nada sai do servidor: o envio fica registrado como simulado.
    if (process.env.PDV_RESUMO_WHATSAPP_REAL !== "1") return { status: "SIMULADO" };
    const enviado = await sendWhatsAppText(destino, texto);
    if (enviado.ok) return { status: "ENVIADO" };
    return { status: "FALHOU", erro: enviado.skipped ? enviado.reason : enviado.error };
  }
  return { status: "PULADO", erro: "O envio por e-mail ainda não está configurado." };
};

let remetente: Remetente = remetentePadrao;
/** Só para testes: troca quem envia. Sem argumento, volta ao padrão. */
export const usarRemetente = (outro?: Remetente) => { remetente = outro ?? remetentePadrao; };

async function tentar(canal: PdvCanalResumo, destino: string, titulo: string, texto: string, chave: string): Promise<Resultado> {
  try {
    const resultado = await remetente(canal, destino, titulo, texto, chave);
    return { status: resultado.status, erro: resultado.erro ? semNumeros(resultado.erro) : null };
  } catch (erro) {
    return { status: "FALHOU", erro: semNumeros(erro instanceof Error ? erro.message : "Erro desconhecido no envio.") };
  }
}

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));
let esperaDaRetentativa = ESPERA_RETENTATIVA_MS;
/** Só para testes. */
export const definirEsperaDaRetentativa = (ms?: number) => { esperaDaRetentativa = ms ?? ESPERA_RETENTATIVA_MS; };

type Pedido = { tipo: PdvResumoTipo; turnoId: string | null; dia: string; base: string };

const pedidoDoTurno = (turnoId: string, dia: string): Pedido => ({ tipo: "TURNO", turnoId, dia, base: `turno:${turnoId}` });
const pedidoDoDia = (dia: string): Pedido => ({ tipo: "DIA", turnoId: null, dia, base: `dia:${dia}` });

async function montar(pedido: Pedido) {
  return pedido.tipo === "TURNO" ? textoDoTurno(await dadosDoTurno(pedido.turnoId!)) : textoDoDia(pedido.dia, await dadosDoDia(pedido.dia));
}

async function gravarEnvio(pedido: Pedido, chave: string, destinatario: { id: string; nome: string; canal: PdvCanalResumo } | null, resultado: Resultado, tentativas: number, autor: Autor) {
  const anterior = await prisma.pdvEnvioResumo.findUnique({ where: { chave }, select: { tentativas: true } });
  const total = (anterior?.tentativas ?? 0) + tentativas;
  const dados = {
    status: resultado.status, tentativas: total, erro: resultado.erro ?? null,
    enviadoEm: resultado.status === "ENVIADO" || resultado.status === "SIMULADO" ? new Date() : null,
  };
  await prisma.pdvEnvioResumo.upsert({
    where: { chave },
    create: {
      chave, tipo: pedido.tipo, turnoId: pedido.turnoId, dataOperacional: dataDaColuna(pedido.dia),
      destinatarioId: destinatario?.id ?? null, canal: destinatario?.canal ?? null, ...dados,
    },
    update: dados,
  });
  await registrarEvento(prisma, autor, {
    chave: `resumo:${chave}:${total}`, tipo: "RESUMO_ENVIADO", turnoId: pedido.turnoId,
    motivo: resultado.erro ?? null,
    depois: { resumo: pedido.tipo, dia: pedido.dia, canal: destinatario?.canal ?? null, destinatario: destinatario?.nome ?? null, status: resultado.status, tentativas: total },
  });
}

// Fechamento e "reenviar" ao mesmo tempo não mandam duas vezes (o backend roda numa instância só).
const emAndamento = new Set<string>();

async function enviar(pedido: Pedido, autor: Autor) {
  if (emAndamento.has(pedido.base)) return;
  emAndamento.add(pedido.base);
  try {
    const destinatarios = await prisma.pdvDestinatarioResumo.findMany({
      where: { ativo: true, ...(pedido.tipo === "TURNO" ? { recebeTurno: true } : { recebeDia: true }) }, orderBy: { nome: "asc" },
    });
    if (destinatarios.length === 0) {
      await gravarEnvio(pedido, `${pedido.base}:sem-destinatario`, null, { status: "PULADO", erro: "Nenhum destinatário ativo do resumo." }, 1, autor);
      return;
    }
    const { titulo, texto } = await montar(pedido);
    for (const d of destinatarios) {
      const chave = `${pedido.base}:${d.id}`;
      const anterior = await prisma.pdvEnvioResumo.findUnique({ where: { chave }, select: { status: true } });
      if (anterior?.status === "ENVIADO" || anterior?.status === "SIMULADO") continue;
      let resultado = await tentar(d.canal, d.destino, titulo, texto, chave);
      let tentativas = 1;
      while (resultado.status === "FALHOU" && tentativas < MAX_TENTATIVAS_POR_ENVIO) {
        await esperar(esperaDaRetentativa);
        resultado = await tentar(d.canal, d.destino, titulo, texto, chave);
        tentativas += 1;
      }
      await gravarEnvio(pedido, chave, d, resultado, tentativas, autor);
    }
  } finally {
    emAndamento.delete(pedido.base);
  }
}

// ── Disparo automático (fora da transação) ──────────────────────────────────
const pendentes = new Set<Promise<void>>();

function emSegundoPlano(contexto: string, trabalho: () => Promise<void>) {
  const tarefa: Promise<void> = trabalho()
    .catch((erro) => console.error(`[pdv-resumo] ${contexto}:`, erro instanceof Error ? erro.message : erro))
    .finally(() => { pendentes.delete(tarefa); });
  pendentes.add(tarefa);
}

/** Para testes e desligamento: espera os envios em segundo plano terminarem. */
export async function aguardarEnviosDoResumo() {
  while (pendentes.size > 0) await Promise.allSettled([...pendentes]);
}

const diaCompleto = async (dia: string) => {
  const turnos = await prisma.turnoCaixa.findMany({ where: { dataOperacional: dataDaColuna(dia) }, select: { numero: true, status: true } });
  return { fechado: turnos.length > 0 && turnos.every((t) => t.status === "FECHADO"), temSegundo: turnos.some((t) => t.numero === 2) };
};

/**
 * Depois do turno fechar: resumo do turno e, se o 2º turno do dia já fechou com o 1º, o do dia.
 * Dia de um turno só tem o resumo do dia mandado quando o turno do dia seguinte abre.
 */
export function aposFecharTurno(turnoId: string, autor: Autor) {
  emSegundoPlano(`turno ${turnoId}`, async () => {
    const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, select: { status: true, dataOperacional: true } });
    if (turno?.status !== "FECHADO") return;
    const dia = diaDaColuna(turno.dataOperacional);
    await enviar(pedidoDoTurno(turnoId, dia), autor);
    const situacao = await diaCompleto(dia);
    if (situacao.fechado && situacao.temSegundo) await enviar(pedidoDoDia(dia), autor);
  });
}

/** Ao abrir o turno de um dia novo: o resumo do dia anterior, se ele fechou e ainda não foi mandado. */
export function aposAbrirTurno(dia: string, autor: Autor) {
  emSegundoPlano(`dia anterior a ${dia}`, async () => {
    const anterior = await prisma.turnoCaixa.findFirst({ where: { dataOperacional: { lt: dataDaColuna(dia) } }, orderBy: { dataOperacional: "desc" }, select: { dataOperacional: true } });
    if (!anterior) return;
    const diaAnterior = diaDaColuna(anterior.dataOperacional);
    if (!(await diaCompleto(diaAnterior)).fechado) return;
    if (await prisma.pdvEnvioResumo.count({ where: { tipo: "DIA", dataOperacional: anterior.dataOperacional, destinatarioId: { not: null } } })) return;
    await enviar(pedidoDoDia(diaAnterior), autor);
  });
}

// ── Consulta e reenvio manual (pdv-turno aprovar) ───────────────────────────
async function envioSerializado(dia: string, turnoId: string | null) {
  const envios = await prisma.pdvEnvioResumo.findMany({
    where: turnoId ? { turnoId } : { tipo: "DIA", dataOperacional: dataDaColuna(dia) },
    orderBy: { createdAt: "asc" }, include: { destinatario: { select: { nome: true } } },
  });
  // "Ninguém cadastrado" deixa de valer quando o resumo já foi tentado para alguém.
  const reais = envios.filter((e) => e.destinatarioId);
  return (reais.length ? reais : envios).map((e) => ({
    id: e.id, tipo: e.tipo, canal: e.canal, destinatario: e.destinatario?.nome ?? null, status: e.status,
    tentativas: e.tentativas, erro: e.erro, enviadoEm: e.enviadoEm, atualizadoEm: e.updatedAt,
  }));
}

export async function enviosDoTurno(turnoId: string) {
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, select: { status: true, dataOperacional: true } });
  if (!turno) throw naoEncontrado("Turno");
  const dia = diaDaColuna(turno.dataOperacional);
  const situacao = await diaCompleto(dia);
  return { turnoFechado: turno.status === "FECHADO", dia, diaFechado: situacao.fechado, turno: await envioSerializado(dia, turnoId), doDia: await envioSerializado(dia, null) };
}

export async function reenviarResumoDoTurno(turnoId: string, autor: Autor) {
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, select: { status: true, dataOperacional: true } });
  if (!turno) throw naoEncontrado("Turno");
  if (turno.status !== "FECHADO") throw conflito("O resumo sai quando o turno fecha: confira os caixas primeiro.");
  await enviar(pedidoDoTurno(turnoId, diaDaColuna(turno.dataOperacional)), autor);
  return enviosDoTurno(turnoId);
}

export async function enviarResumoDoDia(dia: string, autor: Autor) {
  if (!(await diaCompleto(dia)).fechado) throw conflito("O resumo do dia sai quando todos os turnos do dia estiverem fechados.");
  await enviar(pedidoDoDia(dia), autor);
  return envioSerializado(dia, null);
}

// ── Cadastro dos destinatários (pdv-cadastros administrar) ───────────────────
async function exigirAdministrador(autor: Autor) {
  if (!(await temPermissao(autor.userId, "pdv-cadastros", "admin"))) throw new ErroDoPdv(403, "Só quem administra os cadastros do PDV gerencia o resumo.");
}

export type DestinatarioEntrada = { nome: string; canal: "AVISO" | "WHATSAPP"; destino: string; recebeTurno: boolean; recebeDia: boolean; ativo: boolean };

async function validarDestino(dados: DestinatarioEntrada) {
  if (dados.canal === "WHATSAPP") return dados.destino; // já normalizado pelo schema
  const usuario = await prisma.user.findUnique({ where: { id: dados.destino }, select: { isActive: true } });
  if (!usuario?.isActive) throw invalido("Escolha uma pessoa ativa do ERP para receber o aviso.");
  return dados.destino;
}

export async function configuracaoDoResumo(autor: Autor) {
  await exigirAdministrador(autor);
  const [destinatarios, config, pessoas] = await Promise.all([
    prisma.pdvDestinatarioResumo.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }] }),
    prisma.pdvConfiguracao.findUnique({ where: { id: "unica" }, select: { limiteAlertaDiferenca: true } }),
    prisma.user.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return {
    limiteAlertaDiferenca: comoTexto(config?.limiteAlertaDiferenca ?? 0),
    whatsappReal: process.env.PDV_RESUMO_WHATSAPP_REAL === "1",
    pessoas: pessoas.map((p) => ({ id: p.id, nome: p.name })),
    destinatarios: destinatarios.map((d) => ({
      id: d.id, nome: d.nome, canal: d.canal, destino: d.destino, recebeTurno: d.recebeTurno, recebeDia: d.recebeDia, ativo: d.ativo,
    })),
  };
}

export async function salvarDestinatario(id: string | null, dados: DestinatarioEntrada, autor: Autor) {
  await exigirAdministrador(autor);
  const destino = await validarDestino(dados);
  const valores = { nome: dados.nome, canal: dados.canal, destino, recebeTurno: dados.recebeTurno, recebeDia: dados.recebeDia, ativo: dados.ativo };
  try {
    const salvo = id
      ? await prisma.pdvDestinatarioResumo.update({ where: { id }, data: valores })
      : await prisma.pdvDestinatarioResumo.create({ data: valores });
    // O número não vai para o AuditLog: só canal e nome.
    await auditLog({
      userId: autor.userId, action: id ? "PDV_DESTINATARIO_RESUMO_ALTERADO" : "PDV_DESTINATARIO_RESUMO_CRIADO", entity: "PdvDestinatarioResumo", entityId: salvo.id,
      newValue: { nome: salvo.nome, canal: salvo.canal, recebeTurno: salvo.recebeTurno, recebeDia: salvo.recebeDia, ativo: salvo.ativo },
      ipAddress: autor.ipAddress, userAgent: autor.userAgent,
    });
    return configuracaoDoResumo(autor);
  } catch (erro) {
    if (violouUnico(erro)) throw conflito("Este destino já está cadastrado neste canal.");
    if (erro instanceof Error && "code" in erro && erro.code === "P2025") throw naoEncontrado("Destinatário");
    throw erro;
  }
}

export async function salvarLimiteDeAlerta(limite: string, autor: Autor) {
  await exigirAdministrador(autor);
  const antes = await prisma.pdvConfiguracao.findUniqueOrThrow({ where: { id: "unica" }, select: { limiteAlertaDiferenca: true } });
  await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { limiteAlertaDiferenca: arredondar(limite), atualizadoPorId: autor.userId } });
  await auditLog({
    userId: autor.userId, action: "PDV_LIMITE_ALERTA_ALTERADO", entity: "PdvConfiguracao", entityId: "unica",
    previousValue: { limiteAlertaDiferenca: comoTexto(antes.limiteAlertaDiferenca) }, newValue: { limiteAlertaDiferenca: comoTexto(limite) },
    ipAddress: autor.ipAddress, userAgent: autor.userAgent,
  });
  return configuracaoDoResumo(autor);
}

/** "Enviar teste": uma mensagem curta pelo canal, sem registro de resumo. */
export async function enviarTeste(id: string, autor: Autor) {
  await exigirAdministrador(autor);
  const d = await prisma.pdvDestinatarioResumo.findUnique({ where: { id } });
  if (!d) throw naoEncontrado("Destinatário");
  const resultado = await tentar(d.canal, d.destino, "PDV · teste do resumo", "Teste do resumo do PDV: se você recebeu esta mensagem, o envio está funcionando.", `teste:${id}:${randomUUID()}`);
  await auditLog({
    userId: autor.userId, action: "PDV_RESUMO_TESTE", entity: "PdvDestinatarioResumo", entityId: id,
    newValue: { canal: d.canal, status: resultado.status }, ipAddress: autor.ipAddress, userAgent: autor.userAgent,
  });
  return { status: resultado.status, erro: resultado.erro ?? null };
}
