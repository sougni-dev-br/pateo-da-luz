// Turno do Caixa Operacional Diário (1º/2º) visto pelo PDV e sessões de terminal.
// Tabelas próprias: nada aqui grava no faturamento do dia, no formulário do Caixa, no estoque ou na DRE.
import type { Prisma, PdvFichaNaMesa } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { arredondar, comoTexto, somar, ZERO } from "../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, diaEmSaoPaulo } from "../../shared/fuso-sp.js";
import { pessoas as pessoasPorId } from "./pessoas.service.js";
import { decidirAbertura, decidirConfirmacao, type QuemAbreOTurno } from "./abertura.regra.js";
import { abrirCaixasFixos, fecharTurnoSeConferido } from "./caixa.service.js";
import { gravarUmaVez, registrarEvento } from "./evento.service.js";
import { numerosDo } from "./relatorios/numeros.js";
import { aposAbrirTurno, aposFecharTurno } from "./resumo.service.js";
import { conflito, ErroDoPdv, invalido, naoEncontrado, sessaoEhDoAutor, type Autor, type SessaoDoAutor } from "./pdv.erros.js";
import { conferirSenha, temPermissao } from "./senha.service.js";
import { auditar, registrarNaTrilha } from "./trilha.service.js";

type Tx = Prisma.TransactionClient;

/** O que a casa usa para abrir conta, como as telas recebem. */
export const modosDeVenda = (c: { usaMesas: boolean; usaComandas: boolean; usaBalcao: boolean; comandaDe: number; comandaAte: number; fichaNaMesa: PdvFichaNaMesa }) =>
  ({ usaMesas: c.usaMesas, usaComandas: c.usaComandas, usaBalcao: c.usaBalcao, comandaDe: c.comandaDe, comandaAte: c.comandaAte, fichaNaMesa: c.fichaNaMesa });

export async function configuracao(db: Tx | typeof prisma = prisma) {
  const config = await db.pdvConfiguracao.findUnique({ where: { id: "unica" } });
  if (!config) throw conflito("Configuração do PDV ausente. Rode as migrations.");
  return config;
}

/** O turno vendendo e os que esperam conferência: o que a tela "Fechar caixa" do aparelho percorre. */
export async function turnosAFechar() {
  const turnos = await prisma.turnoCaixa.findMany({ where: { status: { in: ["ABERTO", "EM_CONFERENCIA"] } }, select: { id: true }, orderBy: { dataOperacional: "asc" } });
  return { turnos: turnos.map((t) => t.id) };
}

export const turnoAberto = (db: Tx | typeof prisma = prisma) => db.turnoCaixa.findFirst({ where: { status: "ABERTO" } });

/** De quem é a sessão pedida: da pessoa logada no ERP ou do aparelho pareado. */
export type DonoDaSessao = { userId: string } | { aparelhoId: string };

export async function estado(dono: DonoDaSessao, sessaoPedida: string | null = null) {
  const [turno, config, terminais, emConferencia, pontosCaixa, fechados] = await Promise.all([
    turnoAberto(),
    configuracao(),
    prisma.pdvTerminal.findMany({ where: { ativo: true }, orderBy: { nome: "asc" }, select: { id: true, nome: true, tipo: true } }),
    prisma.turnoCaixa.findMany({ where: { status: "EM_CONFERENCIA" }, orderBy: [{ dataOperacional: "asc" }, { numero: "asc" }], select: { id: true, numero: true, dataOperacional: true } }),
    prisma.pdvPontoCaixa.findMany({ where: { ativo: true }, orderBy: { nome: "asc" }, select: { id: true, nome: true } }),
    // Os dois últimos já fechados: o comprovante do caixa se imprime depois da conferência, que fecha o turno.
    prisma.turnoCaixa.findMany({ where: { status: "FECHADO", fechadoEm: { not: null }, caixas: { some: {} } }, orderBy: { fechadoEm: "desc" }, take: 2, select: { id: true, numero: true, dataOperacional: true } }),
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
    turno: turno && {
      id: turno.id, numero: turno.numero, dataOperacional: diaDaColuna(turno.dataOperacional), modoCaixa: turno.modoCaixa, abertoEm: turno.abertoEm,
      aguardaConfirmacao: turno.regraDeAbertura === "ATENDENTE_CONFIRMA" && !turno.confirmadoEm,
    },
    turnosEmConferencia: emConferencia.map((t) => ({ id: t.id, numero: t.numero, dataOperacional: diaDaColuna(t.dataOperacional) })),
    turnosFechados: fechados.map((t) => ({ id: t.id, numero: t.numero, dataOperacional: diaDaColuna(t.dataOperacional) })),
    modoCaixa: config.modoCaixa,
    pontosCaixa,
    sessao,
    terminais,
    configuracao: {
      taxaServicoPercentual: comoTexto(config.taxaServicoPercentual),
      descontoMaximoSemSupervisor: comoTexto(config.descontoMaximoSemSupervisor),
      vendaPorPesoAtiva: config.vendaPorPesoAtiva,
      quemAbreOTurno: config.quemAbreOTurno,
      modos: modosDeVenda(config),
    },
  };
}

export type AbrirTurno = {
  numero: 1 | 2;
  /** Modo FIXO com um ponto só: o fundo do único caixa. */
  fundoTroco?: string;
  /** Modo FIXO: o fundo de cada ponto de caixa ativo. */
  fundos?: Array<{ pontoCaixaId: string; fundoTroco: string }>;
  observacao?: string;
  /** Turno de dia anterior por conferir: quem tem "pdv-turno" aprovar libera com a própria senha e motivo. */
  liberacao?: { supervisorId: string; pin: string; motivo: string };
};

/** Fundos dos caixas fixos: um por ponto ativo, nenhum ponto a mais nem a menos. */
async function fundosDosPontos(dados: AbrirTurno) {
  const pontos = await prisma.pdvPontoCaixa.findMany({ where: { ativo: true }, orderBy: { nome: "asc" }, select: { id: true, nome: true } });
  if (pontos.length === 0) throw conflito("Cadastre um ponto de caixa em Cadastros do PDV › Pontos de caixa antes de abrir o turno.");
  const informados = new Map((dados.fundos ?? []).map((f) => [f.pontoCaixaId, arredondar(f.fundoTroco)]));
  if (informados.size === 0 && pontos.length === 1 && dados.fundoTroco !== undefined) informados.set(pontos[0].id, arredondar(dados.fundoTroco));
  const faltando = pontos.filter((p) => !informados.has(p.id));
  if (faltando.length > 0) throw invalido(`Informe o fundo de troco de: ${faltando.map((p) => p.nome).join(", ")}.`);
  const estranho = [...informados.keys()].find((id) => !pontos.some((p) => p.id === id));
  if (estranho) throw invalido("Um dos pontos de caixa informados não existe ou está inativo.");
  return informados;
}

/** Turno de dia anterior ainda não fechado (aberto esquecido ou em conferência). */
const turnoAnteriorPendente = (dia: string) =>
  prisma.turnoCaixa.findFirst({ where: { status: { not: "FECHADO" }, dataOperacional: { lt: dataDaColuna(dia) } }, orderBy: { dataOperacional: "asc" } });

async function validarLiberacao(liberacao: AbrirTurno["liberacao"], autor: Autor) {
  if (!liberacao) return null;
  // Quem abre não se libera (D4): a liberação é de outra pessoa, como a autorização de supervisor.
  if (liberacao.supervisorId === autor.userId || liberacao.supervisorId === autor.pessoaDaContaLogadaId) {
    await auditar(autor, {
      acao: "PDV_AUTOAPROVACAO_RECUSADA", entidade: "TurnoCaixa",
      entidadeId: liberacao.supervisorId
    });
    throw new ErroDoPdv(403, "Quem abre o turno não libera o dia anterior: chame outra pessoa que confere caixa.");
  }
  // Permissão antes da senha: a resposta não confirma a senha de quem não pode liberar.
  if (!(await temPermissao(liberacao.supervisorId, "pdv-turno", "approve"))) throw new ErroDoPdv(403, "Esta pessoa não pode liberar: precisa conferir caixa no PDV.");
  await conferirSenha({ userId: liberacao.supervisorId, senha: liberacao.pin, autor });
  return { supervisorId: liberacao.supervisorId, motivo: liberacao.motivo };
}

/** Como o turno está abrindo: pelo gestor (de sempre) ou pelo atendente, com a regra da loja. */
export type ComoAbre = { regra: QuemAbreOTurno };
const PELO_GESTOR: ComoAbre = { regra: "GESTOR" };

export async function abrirTurno(dados: AbrirTurno, autor: Autor, como: ComoAbre = PELO_GESTOR) {
  const dia = diaEmSaoPaulo();
  const mesmo = await prisma.turnoCaixa.findUnique({ where: { dataOperacional_numero: { dataOperacional: dataDaColuna(dia), numero: dados.numero } } });
  if (mesmo?.status === "ABERTO") return mesmo;
  if (mesmo) throw conflito(`O ${dados.numero}º turno de hoje já teve as vendas encerradas.`);
  const aberto = await turnoAberto();
  if (aberto) throw conflito(`Já há um turno aberto (${aberto.numero}º turno de ${diaDaColuna(aberto.dataOperacional)}). Encerre as vendas dele antes.`);
  // O dia seguinte não abre com o anterior por bater (D4), salvo liberação. Só o 1º turno do dia é barrado.
  const primeiroDoDia = (await prisma.turnoCaixa.count({ where: { dataOperacional: dataDaColuna(dia) } })) === 0;
  const pendente = primeiroDoDia ? await turnoAnteriorPendente(dia) : null;
  if (pendente && !dados.liberacao) {
    throw new ErroDoPdv(409, `O ${pendente.numero}º turno de ${diaDaColuna(pendente.dataOperacional)} ainda não foi conferido. Confira os caixas dele ou peça a liberação de quem confere.`);
  }
  const liberado = pendente ? await validarLiberacao(dados.liberacao, autor) : null;
  const config = await configuracao();
  const fundos = config.modoCaixa === "FIXO" ? await fundosDosPontos(dados) : new Map<string, ReturnType<typeof arredondar>>();
  const fundoTotal = arredondar(somar(ZERO, ...fundos.values()));
  try {
    const criado = await prisma.$transaction(async (tx) => {
      const turno = await tx.turnoCaixa.create({
        data: {
          dataOperacional: dataDaColuna(dia), numero: dados.numero, fundoTroco: fundoTotal, abertoPorId: autor.userId, observacao: dados.observacao || null,
          modoCaixa: config.modoCaixa, liberadoComDiaAbertoPorId: liberado?.supervisorId ?? null, motivoLiberacao: liberado?.motivo ?? null,
          regraDeAbertura: como.regra,
        },
      });
      const depois = { dia, numero: dados.numero, modoCaixa: config.modoCaixa, regraDeAbertura: como.regra, fundos: Object.fromEntries([...fundos].map(([k, v]) => [k, comoTexto(v)])) };
      await registrarNaTrilha(tx, autor, { acao: "PDV_TURNO_ABERTO", entidade: "TurnoCaixa", entidadeId: turno.id, depois: depois });
      await registrarEvento(tx, autor, { chave: `turno:${turno.id}:aberto`, tipo: "TURNO_ABERTO", turnoId: turno.id, depois });
      if (liberado && pendente) {
        await registrarEvento(tx, autor, {
          chave: `turno:${turno.id}:liberado`, tipo: "DIA_ANTERIOR_LIBERADO", turnoId: turno.id, supervisorId: liberado.supervisorId, motivo: liberado.motivo,
          depois: { turnoPendente: pendente.id, dia: diaDaColuna(pendente.dataOperacional), numero: pendente.numero },
        });
      }
      await abrirCaixasFixos(tx, turno.id, fundos, autor);
      return turno;
    });
    aposAbrirTurno(dia, autor);
    return criado;
  } catch (erro) {
    // Dois cliques ao mesmo tempo: o índice parcial de "um turno aberto" recusa o segundo.
    const agora = await turnoAberto();
    if (agora?.numero === dados.numero && diaDaColuna(agora.dataOperacional) === dia) return agora;
    throw erro;
  }
}

/**
 * Abertura sem a senha do gestor: a pessoa se identificou (nome e senha) e a loja precisa ter escolhido deixar o
 * atendente abrir. Com "gestor confirma depois", o turno nasce provisório. O padrão da loja recusa.
 */
export async function abrirTurnoPeloAtendente(dados: AbrirTurno, autor: Autor) {
  const config = await configuracao();
  const decisao = decidirAbertura(config.quemAbreOTurno, {
    podeAbrir: await temPermissao(autor.userId, "pdv-turno", "create"),
    eGestor: await temPermissao(autor.userId, "pdv-cadastros", "admin"),
  });
  if (!decisao.ok) {
    await auditar(autor, { acao: "PDV_ABERTURA_DE_TURNO_RECUSADA", entidade: "TurnoCaixa", depois: { regraDaLoja: config.quemAbreOTurno, motivo: decisao.motivo } });
    throw new ErroDoPdv(decisao.status, decisao.motivo);
  }
  return abrirTurno(dados, autor, { regra: decisao.regra });
}

/**
 * O gestor confirma o turno aberto pelo atendente (fundo de troco e dados conferidos). Outra pessoa que não a que
 * abriu, com a permissão de conferir caixa. Fica na trilha com quem confirmou e quando.
 */
export async function confirmarTurno(turnoId: string, dados: { observacao?: string }, autor: Autor) {
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId } });
  if (!turno) throw naoEncontrado("Turno");
  const decisao = decidirConfirmacao(
    { regra: turno.regraDeAbertura, confirmadoEm: turno.confirmadoEm, abertoPorId: turno.abertoPorId },
    { id: autor.userId, podeConferir: await temPermissao(autor.userId, "pdv-turno", "approve") },
  );
  if (!decisao.ok) throw new ErroDoPdv(decisao.status, decisao.motivo);
  await prisma.$transaction(async (tx) => {
    const feito = await tx.turnoCaixa.updateMany({ where: { id: turnoId, confirmadoEm: null }, data: { confirmadoPorId: autor.userId, confirmadoEm: new Date() } });
    if (feito.count === 0) return;
    await registrarNaTrilha(tx, autor, { acao: "PDV_TURNO_CONFIRMADO", entidade: "TurnoCaixa", entidadeId: turnoId, depois: { abertoPorId: turno.abertoPorId, fundoTroco: comoTexto(turno.fundoTroco), observacao: dados.observacao || null } });
  });
  return resumoDoTurno(turnoId, autor);
}

/**
 * "Encerrar vendas": o turno sai da venda e fica em conferência. Exige contas fechadas; derruba sessões e
 * identificações. Se não houver caixa por conferir, o turno fecha na hora.
 */
export async function encerrarVendas(turnoId: string, dados: { observacao?: string }, autor: Autor) {
  const ja = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, select: { status: true } });
  if (!ja) throw naoEncontrado("Turno");
  if (ja.status !== "ABERTO") return resumoDoTurno(turnoId, autor);
  await gravarUmaVez(`turno:${turnoId}:encerrado`, () => prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "TurnoCaixa" WHERE "id" = ${turnoId} FOR UPDATE`;
    const turno = await tx.turnoCaixa.findUniqueOrThrow({ where: { id: turnoId } });
    if (turno.status !== "ABERTO") return;
    const abertos = await tx.pdvPedido.count({ where: { turnoId, status: { in: ["ABERTO", "DIVIDIDA"] } } });
    if (abertos > 0) throw conflito(`Há ${abertos} conta(s) aberta(s) neste turno. Feche ou cancele antes de encerrar as vendas.`);
    const semNota = await tx.pdvPedido.count({ where: { turnoId, status: "AGUARDANDO_NOTA" } });
    if (semNota > 0) throw conflito(`Há ${semNota} conta(s) paga(s) esperando a nota fiscal. Reenvie a nota antes de encerrar as vendas.`);
    const agora = new Date();
    await tx.pdvSessao.updateMany({ where: { turnoId, fechadaEm: null }, data: { fechadaEm: agora } });
    // Ninguém continua identificado num aparelho depois do turno.
    await tx.pdvIdentificacao.updateMany({ where: { sessao: { turnoId }, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "TURNO_FECHADO" } });
    const atualizado = await tx.turnoCaixa.update({ where: { id: turnoId }, data: { status: "EM_CONFERENCIA", observacao: dados.observacao || turno.observacao } });
    await registrarEvento(tx, autor, { chave: `turno:${turnoId}:encerrado`, tipo: "VENDAS_ENCERRADAS", turnoId, motivo: dados.observacao || null });
    await registrarNaTrilha(tx, autor, { acao: "PDV_VENDAS_ENCERRADAS", entidade: "TurnoCaixa", entidadeId: turnoId, depois: { observacao: dados.observacao || null, abertoPorId: turno.abertoPorId, fechadoPorId: autor.userId, mesmaPessoaQueAbriu: turno.abertoPorId === autor.userId } });
    await fecharTurnoSeConferido(tx, atualizado, autor);
  }));
  aposFecharTurno(turnoId, autor);
  return resumoDoTurno(turnoId, autor);
}

/**
 * Resumo do turno. Vendas por forma e esperado só para quem confere e só quando nenhum caixa está aberto:
 * com caixa aberto, isso revelaria o esperado de quem ainda vai contar.
 */
export async function resumoDoTurno(turnoId: string, autor: Autor) {
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: turnoId }, include: { movimentos: { orderBy: { em: "asc" } } } });
  if (!turno) throw naoEncontrado("Turno");
  const nomes = new Map((await pessoasPorId([turno.abertoPorId, ...(turno.confirmadoPorId ? [turno.confirmadoPorId] : [])])).map((p) => [p.id, p.nome]));
  const [numeros, caixasAbertos, pode] = await Promise.all([
    numerosDo({ turnoId }),
    prisma.pdvCaixa.count({ where: { turnoId, status: "ABERTO" } }),
    temPermissao(autor.userId, "pdv-turno", "approve"),
  ]);
  // Com caixa aberto, quem não confere não vê total vendido nem sangrias: com um ponto só, dariam para estimar o esperado.
  const valoresOcultos = !pode && caixasAbertos > 0;
  const porForma = pode && caixasAbertos === 0 ? {
    vendasPorForma: Object.fromEntries(numeros.formas.map((f) => [f.forma, comoTexto(f.recebido)])),
    troco: comoTexto(somar(ZERO, ...numeros.formas.map((f) => f.troco))),
  } : null;
  return {
    turno: {
      id: turno.id, numero: turno.numero, status: turno.status, modoCaixa: turno.modoCaixa, dataOperacional: diaDaColuna(turno.dataOperacional),
      abertoEm: turno.abertoEm, fechadoEm: turno.fechadoEm, liberadoComDiaAberto: turno.liberadoComDiaAbertoPorId !== null, motivoLiberacao: turno.motivoLiberacao,
      abertura: {
        regra: turno.regraDeAbertura, abertoPorId: turno.abertoPorId, abertoPor: nomes.get(turno.abertoPorId) ?? null, confirmadoPor: turno.confirmadoPorId ? nomes.get(turno.confirmadoPorId) ?? null : null,
        confirmadoEm: turno.confirmadoEm, aguardaConfirmacao: turno.regraDeAbertura === "ATENDENTE_CONFIRMA" && !turno.confirmadoEm,
      },
    },
    valoresOcultos,
    totalVendido: valoresOcultos ? null : comoTexto(numeros.vendas.total),
    pedidosFechados: numeros.contas,
    pedidosAbertos: numeros.emAberto.contas,
    caixasAbertos,
    porForma,
    movimentos: valoresOcultos ? [] : turno.movimentos.map((m) => ({ id: m.id, caixaId: m.caixaId, tipo: m.tipo, valor: comoTexto(m.valor), motivo: m.motivo, em: m.em })),
  };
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
  if (sessao.turno.status !== "ABERTO") throw conflito("As vendas do turno desta sessão já foram encerradas. Entre no terminal do turno aberto.");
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
  const pessoas = await pessoasPorId(ids);
  return sessoes.map((s) => ({
    id: s.id, abertaEm: s.abertaEm, terminal: s.terminal.nome, operadorId: s.operadorId,
    operador: s.aparelho ? `Aparelho ${s.aparelho.nome}` : pessoas.find((p) => p.id === s.operadorId)?.nome ?? "Pessoa removida",
  }));
}
