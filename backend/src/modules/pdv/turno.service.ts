// Turno do Caixa Operacional Diário (1º/2º) visto pelo PDV e sessões de terminal.
// Tabelas próprias: nada aqui grava no faturamento do dia, no formulário do Caixa, no estoque ou na DRE.
import type { PdvFormaPagamento, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { arredondar, comoTexto, somar, ZERO, type Dinheiro } from "../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, diaEmSaoPaulo } from "../../shared/fuso-sp.js";
import { auditLog } from "../security/security-utils.js";
import { registrarAjuste } from "./auditoria.service.js";
import { esperadoDoTurno } from "./calculo.js";
import { conflito, ErroDoPdv, idempotente, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";

type Tx = Prisma.TransactionClient;

export async function configuracao(db: Tx | typeof prisma = prisma) {
  const config = await db.pdvConfiguracao.findUnique({ where: { id: "unica" } });
  if (!config) throw conflito("Configuração do PDV ausente. Rode as migrations.");
  return config;
}

export const turnoAberto = (db: Tx | typeof prisma = prisma) => db.turnoCaixa.findFirst({ where: { status: "ABERTO" } });

export async function estado(userId: string) {
  const [turno, config, terminais] = await Promise.all([
    turnoAberto(),
    configuracao(),
    prisma.pdvTerminal.findMany({ where: { ativo: true }, orderBy: { nome: "asc" }, select: { id: true, nome: true, tipo: true } }),
  ]);
  const sessao = turno
    ? await prisma.pdvSessao.findFirst({
      where: { turnoId: turno.id, operadorId: userId, fechadaEm: null },
      select: { id: true, terminalId: true, abertaEm: true, terminal: { select: { nome: true, tipo: true } } },
    })
    : null;
  return {
    hoje: diaEmSaoPaulo(),
    turno: turno && { id: turno.id, numero: turno.numero, dataOperacional: diaDaColuna(turno.dataOperacional), fundoTroco: comoTexto(turno.fundoTroco), abertoEm: turno.abertoEm },
    sessao,
    terminais,
    configuracao: {
      taxaServicoPercentual: comoTexto(config.taxaServicoPercentual),
      descontoMaximoSemSupervisor: comoTexto(config.descontoMaximoSemSupervisor),
      vendaPorPesoAtiva: config.vendaPorPesoAtiva,
    },
  };
}

export async function abrirTurno(dados: { numero: 1 | 2; fundoTroco: string; observacao?: string }, autor: Autor) {
  const dia = diaEmSaoPaulo();
  const mesmo = await prisma.turnoCaixa.findUnique({ where: { dataOperacional_numero: { dataOperacional: dataDaColuna(dia), numero: dados.numero } } });
  if (mesmo?.status === "ABERTO") return mesmo;
  if (mesmo) throw conflito(`O ${dados.numero}º turno de hoje já foi fechado.`);
  const aberto = await turnoAberto();
  if (aberto) throw conflito(`Já há um turno aberto (${aberto.numero}º turno de ${diaDaColuna(aberto.dataOperacional)}). Feche-o antes.`);
  try {
    return await prisma.$transaction(async (tx) => {
      const turno = await tx.turnoCaixa.create({
        data: { dataOperacional: dataDaColuna(dia), numero: dados.numero, fundoTroco: arredondar(dados.fundoTroco), abertoPorId: autor.userId, observacao: dados.observacao || null },
      });
      await auditLog({ userId: autor.userId, action: "PDV_TURNO_ABERTO", entity: "TurnoCaixa", entityId: turno.id, newValue: { dia, numero: dados.numero, fundoTroco: dados.fundoTroco }, ipAddress: autor.ipAddress, userAgent: autor.userAgent }, tx);
      return turno;
    });
  } catch (erro) {
    // Dois cliques ao mesmo tempo: o índice parcial de "um turno aberto" recusa o segundo.
    const agora = await turnoAberto();
    if (agora?.numero === dados.numero && diaDaColuna(agora.dataOperacional) === dia) return agora;
    throw erro;
  }
}

async function turnoParaEscrever(tx: Tx, turnoId: string) {
  await tx.$queryRaw`SELECT "id" FROM "TurnoCaixa" WHERE "id" = ${turnoId} FOR UPDATE`;
  const turno = await tx.turnoCaixa.findUnique({ where: { id: turnoId } });
  if (!turno) throw naoEncontrado("Turno");
  return turno;
}

export async function registrarMovimento(turnoId: string, dados: { clientId: string; tipo: "SANGRIA" | "SUPRIMENTO"; valor: string; motivo: string }, autor: Autor) {
  return idempotente(
    () => prisma.turnoCaixaMovimento.findUnique({ where: { clientId: dados.clientId } }),
    () => prisma.$transaction(async (tx) => {
      const turno = await turnoParaEscrever(tx, turnoId);
      if (turno.status !== "ABERTO") throw conflito("O turno está fechado.");
      const valor = arredondar(dados.valor);
      if (dados.tipo === "SANGRIA") {
        const { esperado } = await calcularResumo(tx, turnoId);
        if (valor.gt(esperado.DINHEIRO ?? ZERO)) throw invalido("A sangria passa do dinheiro esperado na gaveta.");
      }
      const movimento = await tx.turnoCaixaMovimento.create({
        data: { clientId: dados.clientId, turnoId, tipo: dados.tipo, valor, motivo: dados.motivo, usuarioId: autor.userId },
      });
      await registrarAjuste(tx, { clientId: dados.clientId, tipo: dados.tipo, turnoId, motivo: dados.motivo, valorDepois: valor }, autor);
      return movimento;
    }),
  );
}

type Resumo = {
  esperado: Record<string, Dinheiro>;
  vendasPorForma: Record<string, Dinheiro>;
  trocoTotal: Dinheiro;
  suprimentos: Dinheiro;
  sangrias: Dinheiro;
  pedidosFechados: number;
  pedidosAbertos: number;
  totalVendido: Dinheiro;
};

async function calcularResumo(db: Tx | typeof prisma, turnoId: string): Promise<Resumo> {
  const [pagamentos, fechados, abertos, movimentos, turno] = await Promise.all([
    db.pdvPagamento.groupBy({
      by: ["forma"],
      where: { status: "APROVADO", pedido: { turnoId, status: "FECHADO" } },
      _sum: { valor: true },
    }),
    db.pdvPedido.aggregate({ where: { turnoId, status: "FECHADO" }, _sum: { trocoValor: true, total: true }, _count: true }),
    db.pdvPedido.count({ where: { turnoId, status: "ABERTO" } }),
    db.turnoCaixaMovimento.groupBy({ by: ["tipo"], where: { turnoId }, _sum: { valor: true } }),
    db.turnoCaixa.findUnique({ where: { id: turnoId }, select: { fundoTroco: true } }),
  ]);
  if (!turno) throw naoEncontrado("Turno");
  const vendasPorForma: Record<string, Dinheiro> = {};
  for (const linha of pagamentos) vendasPorForma[linha.forma] = arredondar(linha._sum.valor ?? 0);
  const movimento = (tipo: string) => arredondar(movimentos.find((m) => m.tipo === tipo)?._sum.valor ?? 0);
  const trocoTotal = arredondar(fechados._sum.trocoValor ?? 0);
  const suprimentos = movimento("SUPRIMENTO");
  const sangrias = movimento("SANGRIA");
  return {
    esperado: esperadoDoTurno({ fundoTroco: turno.fundoTroco, vendasPorForma, trocoTotal, suprimentos, sangrias }),
    vendasPorForma, trocoTotal, suprimentos, sangrias,
    pedidosFechados: fechados._count, pedidosAbertos: abertos,
    totalVendido: arredondar(fechados._sum.total ?? 0),
  };
}

const textos = (registro: Record<string, Dinheiro>) => Object.fromEntries(Object.entries(registro).map(([k, v]) => [k, comoTexto(v)]));

export async function resumoDoTurno(turnoId: string) {
  const turno = await prisma.turnoCaixa.findUnique({
    where: { id: turnoId },
    include: { contagens: true, movimentos: { orderBy: { em: "asc" } } },
  });
  if (!turno) throw naoEncontrado("Turno");
  const resumo = await calcularResumo(prisma, turnoId);
  return {
    turno: { id: turno.id, numero: turno.numero, status: turno.status, dataOperacional: diaDaColuna(turno.dataOperacional), fundoTroco: comoTexto(turno.fundoTroco), abertoEm: turno.abertoEm, fechadoEm: turno.fechadoEm },
    esperado: textos(resumo.esperado),
    vendasPorForma: textos(resumo.vendasPorForma),
    trocoTotal: comoTexto(resumo.trocoTotal),
    suprimentos: comoTexto(resumo.suprimentos),
    sangrias: comoTexto(resumo.sangrias),
    totalVendido: comoTexto(resumo.totalVendido),
    pedidosFechados: resumo.pedidosFechados,
    pedidosAbertos: resumo.pedidosAbertos,
    movimentos: turno.movimentos.map((m) => ({ id: m.id, tipo: m.tipo, valor: comoTexto(m.valor), motivo: m.motivo, em: m.em })),
    contagens: turno.contagens.map((c) => ({ forma: c.forma, esperado: comoTexto(c.esperado), contado: comoTexto(c.contado), diferenca: comoTexto(c.diferenca) })),
  };
}

export async function fecharTurno(turnoId: string, dados: { contagens: Array<{ forma: PdvFormaPagamento; contado: string }>; observacao?: string }, autor: Autor) {
  const ja = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, select: { status: true } });
  if (!ja) throw naoEncontrado("Turno");
  if (ja.status === "FECHADO") return resumoDoTurno(turnoId);
  await prisma.$transaction(async (tx) => {
    const turno = await turnoParaEscrever(tx, turnoId);
    if (turno.status === "FECHADO") return;
    const resumo = await calcularResumo(tx, turnoId);
    if (resumo.pedidosAbertos > 0) throw conflito(`Há ${resumo.pedidosAbertos} conta(s) aberta(s) neste turno. Feche ou cancele antes de fechar o caixa.`);
    const contado = new Map(dados.contagens.map((c) => [c.forma, arredondar(c.contado)]));
    const formas = new Set<string>(["DINHEIRO", ...Object.keys(resumo.esperado), ...contado.keys()]);
    const faltando = [...formas].filter((f) => !contado.has(f as PdvFormaPagamento) && !(resumo.esperado[f] ?? ZERO).isZero());
    if (faltando.length > 0) throw invalido(`Informe a contagem de: ${faltando.join(", ")}.`);
    const linhas = [...formas].map((forma) => {
      const esperado = resumo.esperado[forma] ?? ZERO;
      const contadoForma = contado.get(forma as PdvFormaPagamento) ?? ZERO;
      return { turnoId, forma: forma as PdvFormaPagamento, esperado, contado: contadoForma, diferenca: arredondar(contadoForma.minus(esperado)) };
    });
    await tx.turnoCaixaContagem.createMany({ data: linhas });
    await tx.pdvSessao.updateMany({ where: { turnoId, fechadaEm: null }, data: { fechadaEm: new Date() } });
    await tx.turnoCaixa.update({
      where: { id: turnoId },
      data: { status: "FECHADO", fechadoPorId: autor.userId, fechadoEm: new Date(), observacao: dados.observacao || turno.observacao },
    });
    const diferencaTotal = somar(...linhas.map((l) => l.diferenca));
    await auditLog({
      userId: autor.userId, action: "PDV_TURNO_FECHADO", entity: "TurnoCaixa", entityId: turnoId,
      newValue: { contagens: linhas.map((l) => ({ forma: l.forma, esperado: comoTexto(l.esperado), contado: comoTexto(l.contado), diferenca: comoTexto(l.diferenca) })), diferencaTotal: comoTexto(diferencaTotal) },
      ipAddress: autor.ipAddress, userAgent: autor.userAgent,
    }, tx);
  });
  return resumoDoTurno(turnoId);
}

// ── Sessão de terminal ──────────────────────────────────────────────────────
export async function abrirSessao(terminalId: string, autor: Autor) {
  const turno = await turnoAberto();
  if (!turno) throw conflito("Abra o turno do caixa antes de começar a vender.");
  const terminal = await prisma.pdvTerminal.findUnique({ where: { id: terminalId } });
  if (!terminal?.ativo) throw naoEncontrado("Terminal");
  const aberta = await prisma.pdvSessao.findFirst({ where: { terminalId, fechadaEm: null } });
  if (aberta && aberta.operadorId === autor.userId && aberta.turnoId === turno.id) return aberta;
  if (aberta && aberta.turnoId === turno.id) throw conflito("Este terminal está em uso por outro operador. Peça para encerrar a sessão dele.");
  return prisma.$transaction(async (tx) => {
    // Mesma ordem de travas do resto do PDV (turno primeiro): não cruza com o fechamento do turno.
    const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status" FROM "TurnoCaixa" WHERE "id" = ${turno.id} FOR SHARE`;
    if (linhas[0]?.status !== "ABERTO") throw conflito("O turno foi fechado agora há pouco. Abra um novo turno.");
    // Sessão esquecida de um turno já fechado: encerra antes de abrir a nova.
    if (aberta) await tx.pdvSessao.update({ where: { id: aberta.id }, data: { fechadaEm: new Date() } });
    // Um operador por vez em um terminal; o mesmo operador não fica com duas sessões abertas.
    await tx.pdvSessao.updateMany({ where: { operadorId: autor.userId, fechadaEm: null }, data: { fechadaEm: new Date() } });
    return tx.pdvSessao.create({ data: { turnoId: turno.id, terminalId, operadorId: autor.userId } });
  });
}

export async function encerrarSessao(sessaoId: string, autor: Autor) {
  const sessao = await prisma.pdvSessao.findUnique({ where: { id: sessaoId } });
  if (!sessao) throw naoEncontrado("Sessão");
  if (sessao.operadorId !== autor.userId) throw new ErroDoPdv(403, "Só o próprio operador encerra a sessão.");
  if (sessao.fechadaEm) return sessao;
  return prisma.pdvSessao.update({ where: { id: sessaoId }, data: { fechadaEm: new Date() } });
}
