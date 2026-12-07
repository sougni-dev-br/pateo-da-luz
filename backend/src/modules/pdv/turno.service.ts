// Turno do Caixa Operacional Diário (1º/2º) visto pelo PDV e sessões de terminal.
// Tabelas próprias: nada aqui grava no faturamento do dia, no formulário do Caixa, no estoque ou na DRE.
import type { PdvFormaPagamento, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { arredondar, comoTexto, somar, ZERO, type Dinheiro } from "../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, diaEmSaoPaulo } from "../../shared/fuso-sp.js";
import { auditLog } from "../security/security-utils.js";
import { registrarAjuste } from "./auditoria.service.js";
import { esperadoDoTurno } from "./calculo.js";
import { gravarUmaVez, registrarEvento } from "./evento.service.js";
import { conflito, ErroDoPdv, idempotente, invalido, naoEncontrado, sessaoEhDoAutor, type Autor, type SessaoDoAutor } from "./pdv.erros.js";
import { temPermissao } from "./senha.service.js";

type Tx = Prisma.TransactionClient;

export async function configuracao(db: Tx | typeof prisma = prisma) {
  const config = await db.pdvConfiguracao.findUnique({ where: { id: "unica" } });
  if (!config) throw conflito("Configuração do PDV ausente. Rode as migrations.");
  return config;
}

export const turnoAberto = (db: Tx | typeof prisma = prisma) => db.turnoCaixa.findFirst({ where: { status: "ABERTO" } });

/** De quem é a sessão pedida: da pessoa logada no ERP ou do aparelho pareado. */
export type DonoDaSessao = { userId: string } | { aparelhoId: string };

export async function estado(dono: DonoDaSessao, sessaoPedida: string | null = null) {
  const [turno, config, terminais] = await Promise.all([
    turnoAberto(),
    configuracao(),
    prisma.pdvTerminal.findMany({ where: { ativo: true }, orderBy: { nome: "asc" }, select: { id: true, nome: true, tipo: true } }),
  ]);
  // A mesma pessoa pode ter sessão em mais de um terminal (celular e PC). Só vale a que este aparelho informou:
  // sem ela, a tela pede o terminal (escolher o mesmo terminal devolve a sessão que já estava aberta nele).
  const sessao = turno && sessaoPedida
    ? await prisma.pdvSessao.findFirst({
      where: { id: sessaoPedida, turnoId: turno.id, fechadaEm: null, ...("aparelhoId" in dono ? { aparelhoId: dono.aparelhoId } : { operadorId: dono.userId, aparelhoId: null }) },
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
      await registrarEvento(tx, autor, { chave: `turno:${turno.id}:aberto`, tipo: "TURNO_ABERTO", turnoId: turno.id, depois: { dia, numero: dados.numero, fundoTroco: dados.fundoTroco } });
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
        data: { clientId: dados.clientId, turnoId, tipo: dados.tipo, valor, motivo: dados.motivo, usuarioId: autor.userId, operadorId: autor.userId },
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
    // Ninguém continua identificado num aparelho depois do turno.
    await tx.pdvIdentificacao.updateMany({ where: { sessao: { turnoId }, revogadaEm: null }, data: { revogadaEm: new Date(), motivoFim: "TURNO_FECHADO" } });
    await tx.turnoCaixa.update({
      where: { id: turnoId },
      data: { status: "FECHADO", fechadoPorId: autor.userId, fechadoEm: new Date(), observacao: dados.observacao || turno.observacao },
    });
    const diferencaTotal = somar(...linhas.map((l) => l.diferenca));
    await registrarEvento(tx, autor, {
      chave: `turno:${turnoId}:fechado`, tipo: "TURNO_FECHADO", turnoId, motivo: dados.observacao || null,
      depois: { contagens: linhas.map((l) => ({ forma: l.forma, esperado: comoTexto(l.esperado), contado: comoTexto(l.contado), diferenca: comoTexto(l.diferenca) })), diferencaTotal: comoTexto(diferencaTotal) },
    });
    await auditLog({
      userId: autor.userId, action: "PDV_TURNO_FECHADO", entity: "TurnoCaixa", entityId: turnoId,
      newValue: { contagens: linhas.map((l) => ({ forma: l.forma, esperado: comoTexto(l.esperado), contado: comoTexto(l.contado), diferenca: comoTexto(l.diferenca) })), diferencaTotal: comoTexto(diferencaTotal) },
      ipAddress: autor.ipAddress, userAgent: autor.userAgent,
    }, tx);
  });
  return resumoDoTurno(turnoId);
}

// ── Sessão de terminal ──────────────────────────────────────────────────────

/**
 * Sessão exigida em toda escrita de atendimento: aberta, do turno aberto, de terminal ativo e de quem opera.
 * O fechamento do turno no meio da ação continua barrado pela trava do turno dentro da transação.
 */
export async function sessaoParaAtender(sessaoId: string | null, autor: Autor): Promise<SessaoDoAutor> {
  if (!sessaoId) throw conflito("Entre num terminal antes de atender: a sessão do terminal não foi informada.");
  const sessao = await prisma.pdvSessao.findUnique({ where: { id: sessaoId }, include: { terminal: { select: { ativo: true } }, turno: { select: { status: true } } } });
  if (!sessao || sessao.fechadaEm) throw conflito("Sua sessão no terminal foi encerrada. Entre no terminal de novo.");
  if (sessao.turno.status !== "ABERTO") throw conflito("O turno desta sessão já foi fechado. Entre no terminal do turno aberto.");
  if (!sessao.terminal.ativo) throw conflito("Este terminal foi desativado. Escolha outro terminal.");
  if (!sessaoEhDoAutor(sessao, autor)) throw new ErroDoPdv(403, "Esta sessão de terminal é de outra pessoa ou de outro aparelho.");
  return { id: sessao.id, terminalId: sessao.terminalId, turnoId: sessao.turnoId };
}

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
    // Um operador por terminal. A mesma pessoa pode ter sessão em outro terminal (celular e PC): abrir aqui não derruba lá.
    const sessao = await tx.pdvSessao.create({ data: { turnoId: turno.id, terminalId, operadorId: autor.userId } });
    await registrarEvento(tx, { ...autor, sessao: { id: sessao.id, terminalId, turnoId: turno.id } }, { chave: `sessao:${sessao.id}:aberta`, tipo: "SESSAO_ABERTA" });
    return sessao;
  });
}

/** A própria pessoa encerra a sua sessão; a sessão presa de outra pessoa só com "pdv-turno" aprovar e motivo. */
export async function encerrarSessao(sessaoId: string, motivo: string | undefined, autor: Autor) {
  const sessao = await prisma.pdvSessao.findUnique({ where: { id: sessaoId } });
  if (!sessao) throw naoEncontrado("Sessão");
  const daPropriaPessoa = !sessao.aparelhoId && sessao.operadorId === autor.userId;
  if (!daPropriaPessoa) {
    if (!(await temPermissao(autor.userId, "pdv-turno", "approve"))) throw new ErroDoPdv(403, "Só a própria pessoa, ou quem confere o caixa, encerra esta sessão.");
    if (!motivo) throw invalido("Informe o motivo para encerrar a sessão de outra pessoa.");
  }
  if (sessao.fechadaEm) return sessao;
  const fechada = await gravarUmaVez(`sessao:${sessao.id}:encerrada`, () => prisma.$transaction(async (tx) => {
    const atual = await tx.pdvSessao.update({ where: { id: sessaoId }, data: { fechadaEm: new Date() } });
    await tx.pdvIdentificacao.updateMany({ where: { sessaoId, revogadaEm: null }, data: { revogadaEm: new Date(), motivoFim: "SESSAO_ENCERRADA" } });
    await registrarEvento(tx, { ...autor, sessao: { id: sessao.id, terminalId: sessao.terminalId, turnoId: sessao.turnoId } }, {
      chave: `sessao:${sessao.id}:encerrada`, tipo: "SESSAO_ENCERRADA", motivo: motivo ?? null,
      depois: daPropriaPessoa ? undefined : { operadorDaSessao: sessao.operadorId, aparelhoDaSessao: sessao.aparelhoId },
    });
    return atual;
  }));
  return fechada ?? prisma.pdvSessao.findUniqueOrThrow({ where: { id: sessaoId } });
}

/** Sessões abertas no turno, para quem confere o caixa liberar um terminal preso por sessão esquecida. */
export async function sessoesAbertas(userId: string) {
  if (!(await temPermissao(userId, "pdv-turno", "approve"))) throw new ErroDoPdv(403, "Só quem confere o caixa vê as sessões abertas.");
  const turno = await turnoAberto();
  if (!turno) return [];
  const sessoes = await prisma.pdvSessao.findMany({
    where: { turnoId: turno.id, fechadaEm: null },
    orderBy: { abertaEm: "asc" },
    select: { id: true, abertaEm: true, operadorId: true, terminal: { select: { nome: true } }, aparelho: { select: { nome: true } } },
  });
  const ids = sessoes.map((s) => s.operadorId).filter((id): id is string => id !== null);
  const pessoas = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return sessoes.map((s) => ({
    id: s.id, abertaEm: s.abertaEm, terminal: s.terminal.nome, operadorId: s.operadorId,
    operador: s.aparelho ? `Aparelho ${s.aparelho.nome}` : pessoas.find((p) => p.id === s.operadorId)?.name ?? "Pessoa removida",
  }));
}
