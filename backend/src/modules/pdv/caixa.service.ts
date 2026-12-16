// Caixas do turno (decisão D4: o caixa é batido todo dia). Modo FIXO: um caixa por ponto, aberto com o turno.
// Modo POR_PESSOA: cada pessoa abre o seu. Entrega às cegas (a API não devolve o esperado de caixa aberto) e
// conferência por outra pessoa. O turno fecha quando as vendas foram encerradas e todos os caixas foram conferidos.
import { Prisma, type PdvFormaPagamento } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { diaDaColuna } from "../../shared/fuso-sp.js";
import { arredondar, comoTexto, somar, ZERO, type Dinheiro } from "../../shared/dinheiro.js";
import { abriuOTurnoEPodeFechar, pessoas as pessoasPorId } from "./pessoas.service.js";
import { registrarAjuste } from "./auditoria.service.js";
import { esperadoDoTurno, PagamentoInvalido, situacaoDoPagamento } from "./calculo.js";
import { gravarUmaVez, registrarEvento } from "./evento.service.js";
import { aposFecharTurno } from "./resumo.service.js";
import { conflito, ErroDoPdv, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import { conferirSenha, temPermissao } from "./senha.service.js";
import { confereOProprio, recusaDaConferencia, sangriaPedeSenha, type FechamentoDoTurno } from "./caixa.regra.js";
import { validarSupervisor, type Autorizacao } from "./supervisao.service.js";
import { registrarNaTrilha } from "./trilha.service.js";

const { Decimal } = Prisma;
type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const regrasDaLoja = () => prisma.pdvConfiguracao.findUniqueOrThrow({
  where: { id: "unica" }, select: { quemFechaOCaixa: true, sangriaAtiva: true, senhaNaSangria: true, sangriaSemSenhaAte: true },
});

export type Contagem = { forma: PdvFormaPagamento; contado: string };

// ── Esperado ────────────────────────────────────────────────────────────────

export type EsperadoDoCaixa = {
  esperado: Record<string, Dinheiro>;
  vendasPorForma: Record<string, Dinheiro>;
  troco: Dinheiro;
  suprimentos: Dinheiro;
  sangrias: Dinheiro;
};

/**
 * O que deveria haver no caixa: fundo + pagamentos aprovados neste caixa (também de conta ainda aberta) − troco
 * de cada pagamento + suprimentos − sangrias. Nunca sai pela API enquanto o caixa está aberto.
 */
export async function esperadoDoCaixa(db: Db, caixaId: string): Promise<EsperadoDoCaixa> {
  const [caixa, pagamentos, movimentos] = await Promise.all([
    db.pdvCaixa.findUnique({ where: { id: caixaId }, select: { fundoTroco: true } }),
    db.pdvPagamento.groupBy({ by: ["forma"], where: { caixaId, status: "APROVADO" }, _sum: { valor: true, trocoValor: true } }),
    db.turnoCaixaMovimento.groupBy({ by: ["tipo"], where: { caixaId }, _sum: { valor: true } }),
  ]);
  if (!caixa) throw naoEncontrado("Caixa");
  const vendasPorForma: Record<string, Dinheiro> = {};
  for (const linha of pagamentos) vendasPorForma[linha.forma] = arredondar(linha._sum.valor ?? 0);
  const troco = arredondar(somar(...pagamentos.map((l) => l._sum.trocoValor ?? 0)));
  const movimento = (tipo: string) => arredondar(movimentos.find((m) => m.tipo === tipo)?._sum.valor ?? 0);
  const suprimentos = movimento("SUPRIMENTO");
  const sangrias = movimento("SANGRIA");
  return {
    esperado: esperadoDoTurno({ fundoTroco: caixa.fundoTroco, vendasPorForma, trocoTotal: troco, suprimentos, sangrias }),
    vendasPorForma, troco, suprimentos, sangrias,
  };
}

// ── Travas ──────────────────────────────────────────────────────────────────

/** Ordem de travas do PDV: turno → pedido → caixa. Entregar e conferir não travam pedido. */
async function travarCaixa(tx: Tx, caixaId: string, modo: "FOR UPDATE" | "FOR SHARE") {
  if (modo === "FOR UPDATE") await tx.$queryRaw`SELECT "id" FROM "PdvCaixa" WHERE "id" = ${caixaId} FOR UPDATE`;
  else await tx.$queryRaw`SELECT "id" FROM "PdvCaixa" WHERE "id" = ${caixaId} FOR SHARE`;
  const caixa = await tx.pdvCaixa.findUnique({ where: { id: caixaId } });
  if (!caixa) throw naoEncontrado("Caixa");
  return caixa;
}

async function travarTurno(tx: Tx, turnoId: string, modo: "FOR UPDATE" | "FOR SHARE") {
  if (modo === "FOR UPDATE") await tx.$queryRaw`SELECT "id" FROM "TurnoCaixa" WHERE "id" = ${turnoId} FOR UPDATE`;
  else await tx.$queryRaw`SELECT "id" FROM "TurnoCaixa" WHERE "id" = ${turnoId} FOR SHARE`;
  const turno = await tx.turnoCaixa.findUnique({ where: { id: turnoId } });
  if (!turno) throw naoEncontrado("Turno");
  return turno;
}

const CAIXA_FECHADO = "Este caixa já foi entregue: não recebe mais pagamentos nem movimentos.";

/**
 * Caixa que recebe um pagamento deste autor. FIXO: o do ponto do terminal da sessão. POR_PESSOA: o caixa aberto
 * de quem recebe ("só recebe quem tem caixa aberto"). Trava o caixa em modo compartilhado: a entrega espera.
 */
export async function caixaParaReceber(tx: Tx, autor: Autor, turnoId: string) {
  const turno = await tx.turnoCaixa.findUnique({ where: { id: turnoId }, select: { modoCaixa: true } });
  if (!turno) throw naoEncontrado("Turno");
  let caixaId: string | undefined;
  if (turno.modoCaixa === "FIXO") {
    const terminalId = autor.sessao?.terminalId;
    const terminal = terminalId ? await tx.pdvTerminal.findUnique({ where: { id: terminalId }, select: { pontoCaixaId: true, nome: true } }) : null;
    if (!terminal?.pontoCaixaId) throw conflito("Este terminal não tem ponto de caixa. Defina o ponto em Cadastros do PDV › Terminais.");
    const caixa = await tx.pdvCaixa.findFirst({ where: { turnoId, modo: "FIXO", pontoCaixaId: terminal.pontoCaixaId }, select: { id: true } });
    if (!caixa) throw conflito(`O caixa do ponto deste terminal não foi aberto neste turno. Receba em outro terminal ou peça ao gestor.`);
    caixaId = caixa.id;
  } else {
    const caixa = await tx.pdvCaixa.findFirst({ where: { turnoId, modo: "POR_PESSOA", responsavelId: autor.userId }, select: { id: true } });
    if (!caixa) throw conflito("Abra o seu caixa antes de receber: só recebe pagamento quem tem caixa aberto.");
    caixaId = caixa.id;
  }
  const caixa = await travarCaixa(tx, caixaId, "FOR SHARE");
  if (caixa.status !== "ABERTO") throw conflito(CAIXA_FECHADO);
  return caixa;
}

/**
 * Troco de cada pagamento da conta: sai dos pagamentos em dinheiro, do último para o primeiro, sem passar do valor
 * de cada um (o troco nunca passa do total em dinheiro: situacaoDoPagamento garante). Recalculado a cada
 * pagamento, estorno e no fechamento da conta. Mexer no troco de um caixa já entregue mudaria a contagem dele: recusa.
 */
export async function redistribuirTroco(tx: Tx, pedido: { id: string; total: Prisma.Decimal; parteId?: string | null }) {
  // Conta dividida: o troco é de cada parte (cada pessoa paga a sua), com o total da parte.
  const pagamentos = await tx.pdvPagamento.findMany({
    where: { pedidoId: pedido.id, status: "APROVADO", parteId: pedido.parteId ?? null },
    orderBy: [{ lancadoEm: "asc" }, { id: "asc" }],
    select: { id: true, forma: true, valor: true, trocoValor: true, caixaId: true },
  });
  let troco: Dinheiro;
  try {
    troco = situacaoDoPagamento(pedido.total, pagamentos).troco;
  } catch (erro) {
    // Pagamento acima do total em cartão: quem chamou já recusa; aqui só não distribui.
    if (erro instanceof PagamentoInvalido) return;
    throw erro;
  }
  const devidos = new Map<string, Dinheiro>();
  let resta = troco;
  for (const p of [...pagamentos].reverse()) {
    if (p.forma !== "DINHEIRO" || resta.isZero()) continue;
    const parte = Decimal.min(resta, p.valor);
    devidos.set(p.id, arredondar(parte));
    resta = arredondar(resta.minus(parte));
  }
  const mudam = pagamentos.filter((p) => !arredondar(p.trocoValor).eq(devidos.get(p.id) ?? ZERO));
  // Trava (compartilhada, em ordem de id) os caixas cujo troco muda: uma entrega simultânea espera e conta o troco novo.
  for (const caixaId of [...new Set(mudam.map((p) => p.caixaId))].sort()) {
    const caixa = await travarCaixa(tx, caixaId, "FOR SHARE");
    if (caixa.status !== "ABERTO") throw conflito("O caixa de um pagamento desta conta já foi entregue: o troco não pode mudar.");
  }
  for (const pagamento of mudam) {
    await tx.pdvPagamento.update({ where: { id: pagamento.id }, data: { trocoValor: devidos.get(pagamento.id) ?? ZERO } });
  }
}

// ── Abertura ────────────────────────────────────────────────────────────────

/** Modo FIXO: os caixas de todos os pontos ativos abrem com o turno, com quem abriu como responsável. */
export async function abrirCaixasFixos(tx: Tx, turnoId: string, fundos: Map<string, Dinheiro>, autor: Autor) {
  for (const [pontoCaixaId, fundoTroco] of fundos) {
    const caixa = await tx.pdvCaixa.create({ data: { turnoId, modo: "FIXO", pontoCaixaId, responsavelId: autor.userId, fundoTroco } });
    await registrarEvento(tx, autor, {
      chave: `caixa:${caixa.id}:aberto`, tipo: "CAIXA_ABERTO", turnoId, caixaId: caixa.id, depois: { pontoCaixaId, fundoTroco: comoTexto(fundoTroco) },
    });
  }
}

/** Modo POR_PESSOA: a pessoa abre o próprio caixa no turno aberto. Abrir de novo devolve o que já existe. */
export async function abrirMeuCaixa(turnoId: string, dados: { fundoTroco: string; observacao?: string }, autor: Autor) {
  const existente = await prisma.pdvCaixa.findFirst({ where: { turnoId, modo: "POR_PESSOA", responsavelId: autor.userId } });
  if (existente) {
    if (existente.status !== "ABERTO") throw conflito("Você já entregou o seu caixa neste turno.");
    return caixaSerializado(existente, autor, false);
  }
  const caixa = await gravarUmaVez(`caixa:${turnoId}:${autor.userId}:aberto`, () => prisma.$transaction(async (tx) => {
    const turno = await travarTurno(tx, turnoId, "FOR SHARE");
    if (turno.status !== "ABERTO") throw conflito("As vendas deste turno já foram encerradas.");
    if (turno.modoCaixa !== "POR_PESSOA") throw conflito("Neste turno os caixas são fixos: eles abrem junto com o turno.");
    const novo = await tx.pdvCaixa.create({
      data: { turnoId, modo: "POR_PESSOA", responsavelId: autor.userId, fundoTroco: arredondar(dados.fundoTroco), observacao: dados.observacao || null },
    });
    await registrarEvento(tx, autor, {
      chave: `caixa:${turnoId}:${autor.userId}:aberto`, tipo: "CAIXA_ABERTO", turnoId, caixaId: novo.id, depois: { fundoTroco: comoTexto(novo.fundoTroco) },
    });
    return novo;
  }));
  const gravado = caixa ?? await prisma.pdvCaixa.findFirstOrThrow({ where: { turnoId, modo: "POR_PESSOA", responsavelId: autor.userId } });
  return caixaSerializado(gravado, autor, false);
}

// ── Sangria e suprimento ────────────────────────────────────────────────────

/** Qual caixa recebe o movimento: o informado, o próprio (por pessoa) ou o único aberto (fixo). */
async function caixaDoMovimento(tx: Tx, turno: { id: string; modoCaixa: string }, caixaId: string | undefined, autor: Autor) {
  if (caixaId) return caixaId;
  if (turno.modoCaixa === "POR_PESSOA") {
    const meu = await tx.pdvCaixa.findFirst({ where: { turnoId: turno.id, responsavelId: autor.userId }, select: { id: true } });
    if (!meu) throw conflito("Abra o seu caixa antes de lançar sangria ou suprimento.");
    return meu.id;
  }
  // Um ponto só (o caso do Pateo): é ele, mesmo já entregue (aí a recusa diz que foi entregue).
  const caixas = await tx.pdvCaixa.findMany({ where: { turnoId: turno.id }, select: { id: true, status: true } });
  const abertos = caixas.filter((c) => c.status === "ABERTO");
  if (caixas.length === 1) return caixas[0].id;
  if (abertos.length !== 1) throw invalido("Escolha o caixa do movimento.");
  return abertos[0].id;
}

export async function registrarMovimento(
  turnoId: string,
  dados: { clientId: string; tipo: "SANGRIA" | "SUPRIMENTO"; valor: string; motivo: string; caixaId?: string; autorizacao?: Autorizacao },
  autor: Autor,
) {
  const ja = await prisma.turnoCaixaMovimento.findUnique({ where: { clientId: dados.clientId } });
  if (ja) {
    // Repetição do mesmo envio: só devolve o movimento a quem o lançou, no mesmo turno.
    if (ja.turnoId !== turnoId || ja.usuarioId !== autor.userId) throw conflito("Este identificador de envio já foi usado em outro lançamento.");
    return movimentoSerializado(ja);
  }
  const config = await regrasDaLoja();
  let supervisorId: string | null = null;
  if (dados.tipo === "SANGRIA") {
    if (!config.sangriaAtiva) throw new ErroDoPdv(403, "Nesta loja a sangria está desligada.");
    if (sangriaPedeSenha(config, arredondar(dados.valor))) supervisorId = await validarSupervisor(dados.autorizacao, autor);
  }
  const gravado = await gravarUmaVez(`${dados.clientId}:evt:1`, () => prisma.$transaction(async (tx) => {
    const turno = await travarTurno(tx, turnoId, "FOR SHARE");
    if (turno.status !== "ABERTO") throw conflito("As vendas deste turno já foram encerradas.");
    const caixa = await travarCaixa(tx, await caixaDoMovimento(tx, turno, dados.caixaId, autor), "FOR UPDATE");
    if (caixa.turnoId !== turnoId) throw naoEncontrado("Caixa");
    if (caixa.status !== "ABERTO") throw conflito(CAIXA_FECHADO);
    if (caixa.modo === "POR_PESSOA" && caixa.responsavelId !== autor.userId && !(await temPermissao(autor.userId, "pdv-turno", "approve"))) {
      throw new ErroDoPdv(403, "Só o responsável por este caixa, ou quem confere, lança movimento nele.");
    }
    const valor = arredondar(dados.valor);
    // A sangria acima do esperado não é recusada (a recusa revelaria o esperado): fica marcada para a conferência.
    const acimaDoEsperado = dados.tipo === "SANGRIA" && valor.gt((await esperadoDoCaixa(tx, caixa.id)).esperado.DINHEIRO ?? ZERO);
    const movimento = await tx.turnoCaixaMovimento.create({
      data: { clientId: dados.clientId, turnoId, caixaId: caixa.id, tipo: dados.tipo, valor, motivo: dados.motivo, usuarioId: autor.userId, operadorId: autor.userId, acimaDoEsperado },
    });
    await registrarAjuste(tx, { clientId: dados.clientId, tipo: dados.tipo, turnoId, caixaId: caixa.id, motivo: dados.motivo, valorDepois: valor, supervisorId, detalhe: { caixaId: caixa.id, acimaDoEsperado, ...(dados.tipo === "SANGRIA" ? { senhaNaSangria: config.senhaNaSangria } : {}) } }, autor);
    return movimento;
  }));
  return movimentoSerializado(gravado ?? await prisma.turnoCaixaMovimento.findUniqueOrThrow({ where: { clientId: dados.clientId } }));
}

/** Sem `acimaDoEsperado`: quem lança não pode deduzir o esperado pela resposta. */
const movimentoSerializado = (m: { id: string; caixaId: string; tipo: string; valor: Prisma.Decimal; motivo: string; em: Date }) =>
  ({ id: m.id, caixaId: m.caixaId, tipo: m.tipo, valor: comoTexto(m.valor), motivo: m.motivo, em: m.em });

// ── Entrega às cegas ────────────────────────────────────────────────────────

export async function entregarCaixa(caixaId: string, dados: { contagens: Contagem[]; observacao?: string }, autor: Autor) {
  const atual = await prisma.pdvCaixa.findUnique({ where: { id: caixaId } });
  if (!atual) throw naoEncontrado("Caixa");
  if (atual.status !== "ABERTO") {
    if (atual.entreguePorId === autor.userId) return caixaSerializado(atual, autor, false);
    throw conflito("Este caixa já foi entregue.");
  }
  if (atual.modo === "POR_PESSOA" && atual.responsavelId !== autor.userId && !(await temPermissao(autor.userId, "pdv-turno", "approve"))) {
    throw new ErroDoPdv(403, "Só o responsável entrega o próprio caixa (ou quem confere, se ele não puder).");
  }
  if (!dados.contagens.some((c) => c.forma === "DINHEIRO")) throw invalido("Informe quanto há em dinheiro na gaveta (zero, se não houver).");
  await gravarUmaVez(`caixa:${caixaId}:entregue`, () => prisma.$transaction(async (tx) => {
    const turno = await travarTurno(tx, atual.turnoId, "FOR SHARE");
    const caixa = await travarCaixa(tx, caixaId, "FOR UPDATE");
    if (caixa.status !== "ABERTO") {
      if (caixa.entreguePorId === autor.userId) return; // clique repetido: a primeira entrega já valeu
      throw conflito("Este caixa já foi entregue.");
    }
    // Caixa fixo é a gaveta do ponto: só sai depois de encerradas as vendas (senão prende as contas do salão).
    if (caixa.modo === "FIXO" && turno.status === "ABERTO") throw conflito("O caixa do ponto é entregue depois de encerrar as vendas do turno.");
    // Por pessoa: conta aberta com pagamento recebido aqui ainda pode mudar o troco ou pedir estorno neste caixa.
    const pendentes = await tx.pdvPagamento.count({ where: { caixaId, status: "APROVADO", pedido: { status: { in: ["ABERTO", "AGUARDANDO_NOTA", "DIVIDIDA"] } } } });
    if (pendentes > 0) throw conflito("Há conta aberta ou esperando a nota fiscal com pagamento recebido neste caixa. Feche a conta antes de entregar.");
    const { esperado } = await esperadoDoCaixa(tx, caixaId);
    // Forma não contada vale zero: pedir só as formas com esperado revelaria o esperado.
    const contado = new Map(dados.contagens.map((c) => [c.forma as string, arredondar(c.contado)]));
    const formas = new Set<string>([...contado.keys(), ...Object.keys(esperado).filter((f) => !esperado[f].isZero())]);
    const linhas = [...formas].map((forma) => {
      const esperadoForma = esperado[forma] ?? ZERO;
      const contadoForma = contado.get(forma) ?? ZERO;
      return { turnoId: caixa.turnoId, caixaId, forma: forma as PdvFormaPagamento, esperado: esperadoForma, contado: contadoForma, diferenca: arredondar(contadoForma.minus(esperadoForma)) };
    });
    await tx.turnoCaixaContagem.createMany({ data: linhas });
    await tx.pdvCaixa.update({ where: { id: caixaId }, data: { status: "ENTREGUE", entregueEm: new Date(), entreguePorId: autor.userId, observacao: dados.observacao || caixa.observacao } });
    await registrarEvento(tx, autor, {
      chave: `caixa:${caixaId}:entregue`, tipo: "CAIXA_ENTREGUE", turnoId: caixa.turnoId, caixaId, motivo: dados.observacao || null,
      depois: { contagens: linhas.map((l) => ({ forma: l.forma, contado: comoTexto(l.contado), esperado: comoTexto(l.esperado), diferenca: comoTexto(l.diferenca) })) },
    });
  }));
  return caixaSerializado(await prisma.pdvCaixa.findUniqueOrThrow({ where: { id: caixaId } }), autor, false);
}

// ── Conferência ────────────────────────────────────────────

export async function conferirCaixa(caixaId: string, dados: { recontagens?: Contagem[]; justificativa?: string; senha?: string }, autor: Autor) {
  const atual = await prisma.pdvCaixa.findUnique({ where: { id: caixaId } });
  if (!atual) throw naoEncontrado("Caixa");
  // No aparelho, a identificação vale por uma janela: quem entregou poderia conferir em nome de quem se afastou.
  if (autor.aparelhoId) {
    if (!dados.senha) throw new ErroDoPdv(403, "Digite a sua senha do PDV para conferir o caixa.");
    await conferirSenha({ userId: autor.userId, senha: dados.senha, autor });
  }
  if (atual.status === "CONFERIDO") return caixaSerializado(atual, autor, true);
  if (atual.status !== "ENTREGUE") throw conflito("O caixa ainda não foi entregue: quem é responsável conta e entrega primeiro.");
  const { quemFechaOCaixa } = await regrasDaLoja();
  const recusa = recusaDaConferencia(quemFechaOCaixa, atual, autor.userId);
  if (recusa) throw new ErroDoPdv(403, recusa);
  await gravarUmaVez(`caixa:${caixaId}:conferido`, () => prisma.$transaction(async (tx) => {
    const turno = await travarTurno(tx, atual.turnoId, "FOR UPDATE");
    const caixa = await travarCaixa(tx, caixaId, "FOR UPDATE");
    if (caixa.status !== "ENTREGUE") {
      if (caixa.conferidoPorId === autor.userId) return; // clique repetido: a primeira conferência já valeu
      throw conflito("Este caixa já foi conferido.");
    }
    const { esperado } = await esperadoDoCaixa(tx, caixaId);
    const contagens = await tx.turnoCaixaContagem.findMany({ where: { caixaId } });
    const recontado = new Map((dados.recontagens ?? []).map((c) => [c.forma as string, arredondar(c.contado)]));
    // Forma que quem entregou não contou: entra com contado zero na entrega e o valor recontado.
    for (const forma of [...recontado.keys()].filter((f) => !contagens.some((c) => c.forma === f))) {
      contagens.push(await tx.turnoCaixaContagem.create({ data: { turnoId: caixa.turnoId, caixaId, forma: forma as PdvFormaPagamento, esperado: esperado[forma] ?? ZERO, contado: ZERO, diferenca: ZERO } }));
    }
    const finais = [];
    for (const c of contagens) {
      const esperadoForma = esperado[c.forma] ?? ZERO;
      const conferido = recontado.get(c.forma) ?? null;
      const diferenca = arredondar((conferido ?? c.contado).minus(esperadoForma));
      await tx.turnoCaixaContagem.update({ where: { id: c.id }, data: { esperado: esperadoForma, contadoConferencia: conferido, diferenca } });
      finais.push({ forma: c.forma, esperado: esperadoForma, contado: c.contado, contadoConferencia: conferido, diferenca });
    }
    const comDiferenca = finais.some((f) => !f.diferenca.isZero());
    // Recontagem que muda o que foi entregue também se justifica: senão bastaria "recontar" com o esperado na tela.
    const recontagemMudou = finais.some((f) => f.contadoConferencia !== null && !f.contadoConferencia.equals(f.contado));
    const sangriaAcima = await tx.turnoCaixaMovimento.count({ where: { caixaId, acimaDoEsperado: true } });
    const justificativa = dados.justificativa?.trim() || null;
    if ((comDiferenca || recontagemMudou || sangriaAcima > 0) && (!justificativa || justificativa.length < 3)) {
      throw invalido(comDiferenca ? "Há diferença no caixa: escreva a justificativa."
        : recontagemMudou ? "A recontagem mudou o que foi entregue: escreva a justificativa."
          : "Houve sangria acima do esperado: escreva a justificativa.");
    }
    await tx.pdvCaixa.update({ where: { id: caixaId }, data: {
      status: "CONFERIDO", conferidoEm: new Date(), conferidoPorId: autor.userId, justificativaDiferenca: justificativa,
      // Marca toda conferência do próprio responsável pela regra da loja, tenha ele entregado ou não.
      conferenciaPropria: confereOProprio(quemFechaOCaixa, caixa, autor.userId),
    } });
    const diferencaTotal = somar(...finais.map((f) => f.diferenca));
    await registrarEvento(tx, autor, {
      chave: `caixa:${caixaId}:conferido`, tipo: "CAIXA_CONFERIDO", turnoId: caixa.turnoId, caixaId, motivo: justificativa,
      depois: {
        contagens: finais.map((f) => ({ forma: f.forma, esperado: comoTexto(f.esperado), contado: comoTexto(f.contado), recontado: f.contadoConferencia ? comoTexto(f.contadoConferencia) : null, diferenca: comoTexto(f.diferenca) })),
        diferencaTotal: comoTexto(diferencaTotal), recontagemMudou, sangriaAcimaDoEsperado: sangriaAcima,
        quemFechaOCaixa, porQuemEntregou: caixa.entreguePorId === autor.userId, conferenciaPropria: confereOProprio(quemFechaOCaixa, caixa, autor.userId),
      },
    });
    await fecharTurnoSeConferido(tx, turno, autor);
  }));
  aposFecharTurno(atual.turnoId, autor);
  return caixaSerializado(await prisma.pdvCaixa.findUniqueOrThrow({ where: { id: caixaId } }), autor, true);
}

/** Vendas encerradas e todos os caixas conferidos: o turno fecha. Chamada com o turno travado (FOR UPDATE). */
export async function fecharTurnoSeConferido(tx: Tx, turno: { id: string; status: string; observacao: string | null }, autor: Autor) {
  if (turno.status !== "EM_CONFERENCIA") return false;
  const caixas = await tx.pdvCaixa.findMany({ where: { turnoId: turno.id }, select: { id: true, status: true } });
  if (caixas.some((c) => c.status !== "CONFERIDO")) return false;
  const contagens = await tx.turnoCaixaContagem.findMany({ where: { turnoId: turno.id }, select: { diferenca: true } });
  const diferencaTotal = comoTexto(somar(...contagens.map((c) => c.diferenca)));
  await tx.turnoCaixa.update({ where: { id: turno.id }, data: { status: "FECHADO", fechadoPorId: autor.userId, fechadoEm: new Date() } });
  await registrarEvento(tx, autor, { chave: `turno:${turno.id}:fechado`, tipo: "TURNO_FECHADO", turnoId: turno.id, depois: { caixas: caixas.length, diferencaTotal } });
  await registrarNaTrilha(tx, autor, {
    acao: "PDV_TURNO_FECHADO", entidade: "TurnoCaixa", entidadeId: turno.id,
    depois: { caixas: caixas.length, diferencaTotal }
  });
  return true;
}

// ── Consulta ────────────────────────────────────────────────────────────────

type CaixaLinha = Prisma.PdvCaixaGetPayload<object>;

/**
 * O esperado, a contagem e a diferença só saem de caixa já entregue e para quem confere (pdv-turno aprovar).
 * Enquanto o caixa está aberto, ninguém vê o esperado: é a entrega às cegas.
 */
async function caixaSerializado(caixa: CaixaLinha, autor: Autor, podeConferir: boolean | null, regra?: FechamentoDoTurno) {
  const temAprovacao = podeConferir ?? await temPermissao(autor.userId, "pdv-turno", "approve");
  // Onde a loja deixa, quem abriu o caixa vê o esperado do próprio para conferir, sempre depois de entregar.
  const proprio = confereOProprio(regra ?? (await regrasDaLoja()).quemFechaOCaixa, caixa, autor.userId);
  const pode = temAprovacao || proprio;
  const base = {
    id: caixa.id, turnoId: caixa.turnoId, modo: caixa.modo, pontoCaixaId: caixa.pontoCaixaId, responsavelId: caixa.responsavelId,
    fundoTroco: comoTexto(caixa.fundoTroco), status: caixa.status, abertoEm: caixa.abertoEm, entregueEm: caixa.entregueEm,
    entreguePorId: caixa.entreguePorId, conferidoEm: caixa.conferidoEm, conferidoPorId: caixa.conferidoPorId,
    justificativaDiferenca: caixa.justificativaDiferenca, observacao: caixa.observacao, legado: caixa.legado,
    meu: caixa.responsavelId === autor.userId,
    confiroOProprio: proprio,
    conferenciaPropria: caixa.conferenciaPropria,
  };
  if (caixa.status === "ABERTO" || !pode) return { ...base, conferencia: null };
  const [{ vendasPorForma, troco }, contagens, movimentos] = await Promise.all([
    esperadoDoCaixa(prisma, caixa.id),
    prisma.turnoCaixaContagem.findMany({ where: { caixaId: caixa.id }, orderBy: { forma: "asc" } }),
    prisma.turnoCaixaMovimento.findMany({ where: { caixaId: caixa.id }, orderBy: { em: "asc" } }),
  ]);
  return {
    ...base,
    conferencia: {
      // O que entrou em vendas neste caixa; no dinheiro, já sem o troco que voltou.
      recebido: Object.fromEntries(Object.entries(vendasPorForma).map(([forma, valor]) => [forma, comoTexto(forma === "DINHEIRO" ? valor.minus(troco) : valor)])),
      contagens: contagens.map((c) => ({
        forma: c.forma, esperado: comoTexto(c.esperado), contado: comoTexto(c.contado),
        contadoConferencia: c.contadoConferencia === null ? null : comoTexto(c.contadoConferencia), diferenca: comoTexto(c.diferenca),
      })),
      movimentos: movimentos.map((m) => ({ ...movimentoSerializado(m), acimaDoEsperado: m.acimaDoEsperado })),
    },
  };
}

/** Os caixas do turno, com nomes. Esperado só para quem confere e só de caixa entregue ou conferido. */
export async function listarCaixas(turnoId: string, autor: Autor) {
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, select: { id: true, modoCaixa: true, status: true, numero: true, dataOperacional: true } });
  if (!turno) throw naoEncontrado("Turno");
  const caixas = await prisma.pdvCaixa.findMany({ where: { turnoId }, orderBy: { abertoEm: "asc" }, include: { pontoCaixa: { select: { nome: true } } } });
  const [pode, config] = await Promise.all([temPermissao(autor.userId, "pdv-turno", "approve"), regrasDaLoja()]);
  const ids = [...new Set(caixas.flatMap((c) => [c.responsavelId, c.entreguePorId, c.conferidoPorId]).filter((id): id is string => Boolean(id)))];
  const pessoas = new Map((await pessoasPorId(ids)).map((p) => [p.id, p.nome]));
  const nome = (id: string | null) => (id ? pessoas.get(id) ?? "Pessoa removida" : null);
  const possoEncerrar = turno.status === "ABERTO" && (pode || (await abriuOTurnoEPodeFechar(autor.userId, `/pdv/turno/${turnoId}/encerrar`, "POST")));
  return {
    turno: { ...turno, dataOperacional: diaDaColuna(turno.dataOperacional) },
    podeConferir: pode,
    quemFechaOCaixa: config.quemFechaOCaixa,
    possoEncerrar,
    sangria: { ativa: config.sangriaAtiva, senha: config.senhaNaSangria, semSenhaAte: comoTexto(config.sangriaSemSenhaAte) },
    caixas: await Promise.all(caixas.map(async (c) => ({
      ...(await caixaSerializado(c, autor, pode, config.quemFechaOCaixa)),
      nome: c.pontoCaixa?.nome ?? `Caixa de ${nome(c.responsavelId)}`,
      responsavel: nome(c.responsavelId), entreguePor: nome(c.entreguePorId), conferidoPor: nome(c.conferidoPorId),
    }))),
  };
}
