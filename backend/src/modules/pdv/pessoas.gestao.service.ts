// Cadastros do PDV › Pessoas e papéis (fase A1, §8.5): cadastrar pessoa só do PDV, vincular uma conta do ERP,
// desligar e religar, escolher papel e ajuste individual. Tudo exige "pdv-cadastros" administrar e deixa evento na
// trilha. Ninguém mexe em si mesmo (para não se trancar fora nem se dar poder). Nunca devolve hash nem código.
import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { ponte } from "./erp/ponte.js";
import { chaveDoEvento, registrarEvento } from "./evento.service.js";
import { conflito, ErroDoPdv, invalido, naoEncontrado, violouUnico, type Autor } from "./pdv.erros.js";
import {
  ACOES_PDV, acoesDaLinha, CHAVES_PDV, linhaDasAcoes, normalizar, permissoesEfetivas, type Acoes, type ChavePdv,
  type MapaDePermissoes, type PapelParaCalculo,
} from "./permissoes.js";
import { permissoesDaPessoa, permissoesGravadas, temPermissao } from "./pessoas.service.js";
import { auditar } from "./trilha.service.js";

type Tx = Prisma.TransactionClient;

async function exigirGestor(autor: Autor) {
  if (!(await temPermissao(autor.userId, "pdv-cadastros", "admin"))) throw new ErroDoPdv(403, "Só quem administra os cadastros do PDV gerencia pessoas.");
}

function naoEmSiMesmo(pessoaId: string, autor: Autor) {
  if (pessoaId === autor.userId) throw new ErroDoPdv(403, "Ninguém altera o próprio cadastro no PDV. Peça a outro gestor.");
}

const excede = (mapa: MapaDePermissoes, limite: MapaDePermissoes) =>
  CHAVES_PDV.some((chave) => ACOES_PDV.some((acao) => mapa[chave][acao] && !limite[chave][acao]));

/**
 * Hierarquia: o gestor só mexe em quem não pode mais do que ele e só dá o que ele mesmo tem. Sem isso, quem administra
 * os cadastros poderia desligar o dono ou dar "Administrador" (fiscal incluído) a qualquer um.
 */
async function exigirAlcance(autor: Autor, ...mapas: MapaDePermissoes[]) {
  const limite = await permissoesDaPessoa(autor.userId);
  if (mapas.some((mapa) => excede(mapa, limite))) {
    throw new ErroDoPdv(403, "Você só gerencia quem não pode mais do que você e só dá permissões que você mesmo tem.");
  }
}

async function papelParaCalculo(papelId: string | null): Promise<PapelParaCalculo | null> {
  if (!papelId) return null;
  const papel = await prisma.pdvPapel.findUnique({ where: { id: papelId }, include: { permissoes: true } });
  return papel?.ativo ? { tudo: papel.tudo, permissoes: Object.fromEntries(papel.permissoes.map((l) => [l.chave, acoesDaLinha(l)])) } : null;
}

/** Reenvio de uma alteração já gravada com este clientId: não grava de novo. */
async function jaGravado(clientId: string) {
  return Boolean(await prisma.pdvEvento.findUnique({ where: { chave: chaveDoEvento(clientId) }, select: { id: true } }));
}

const estadoDaSenha = (senha: { ativo: boolean; bloqueadoAte: Date | null } | undefined, agora: Date) =>
  !senha ? "SEM_SENHA" : !senha.ativo ? "BLOQUEADA_PELO_GESTOR" : senha.bloqueadoAte && senha.bloqueadoAte > agora ? "BLOQUEADA_POR_ERROS" : "ATIVA";

/** Os papéis e o que cada um dá. */
export async function papeis(autor: Autor) {
  await exigirGestor(autor);
  const lidos = await prisma.pdvPapel.findMany({ where: { ativo: true }, include: { permissoes: true }, orderBy: { nome: "asc" } });
  return lidos.map((p) => ({
    id: p.id, nome: p.nome, descricao: p.descricao, tudo: p.tudo,
    permissoes: permissoesEfetivas({ tudo: p.tudo, permissoes: Object.fromEntries(p.permissoes.map((l) => [l.chave, acoesDaLinha(l)])) }, {}),
  }));
}

/** Todas as pessoas, ativas ou não: papel, ajustes ("sem ajuste" ≠ "ajuste zerado"), permissão efetiva e senha. */
export async function listarPessoas(autor: Autor, agora = new Date()) {
  await exigirGestor(autor);
  const [lidas, senhas] = await Promise.all([
    prisma.pdvPessoa.findMany({
      include: { papel: { include: { permissoes: true } }, permissoes: true }, orderBy: [{ ativo: "desc" }, { nome: "asc" }, { id: "asc" }],
    }),
    prisma.pdvSenha.findMany({ select: { pessoaId: true, ativo: true, bloqueadoAte: true, atualizadoEm: true } }),
  ]);
  const porCodigo = await senhasDefinidasPorCodigo(senhas.map((s) => s.pessoaId));
  const ligadas = lidas.flatMap((p) => (p.usuarioErpId ? [p.usuarioErpId] : []));
  const contas = ponte().temErp && ligadas.length ? new Map((await ponte().usuarios(ligadas)).map((u) => [u.id, u])) : null;
  return lidas.map((p) => {
    const conta = p.usuarioErpId && contas ? contas.get(p.usuarioErpId) ?? null : null;
    const ativoNoErp = !p.usuarioErpId || !contas ? null : Boolean(conta?.ativo);
    const ativoEfetivo = p.ativo && ativoNoErp !== false;
    const papel = p.papel?.ativo ? { tudo: p.papel.tudo, permissoes: Object.fromEntries(p.papel.permissoes.map((l) => [l.chave, acoesDaLinha(l)])) } : null;
    const ajustes = Object.fromEntries(p.permissoes.map((l) => [l.chave, acoesDaLinha(l)])) as Partial<Record<ChavePdv, Acoes>>;
    const permissoes = ativoEfetivo ? permissoesEfetivas(papel, ajustes) : permissoesEfetivas(null, {});
    const senha = senhas.find((s) => s.pessoaId === p.id);
    return {
      id: p.id, nome: p.nome, origem: p.origem,
      ativo: p.ativo, ativoNoErp, ativoEfetivo, motivoDesativacao: p.motivoDesativacao, desativadaEm: p.desativadaEm,
      contaDoErp: p.usuarioErpId ? { id: p.usuarioErpId, nome: conta?.nome ?? null } : null,
      papel: p.papel ? { id: p.papel.id, nome: p.papel.nome } : null,
      ajustes, permissoes,
      vende: permissoes.pdv.create, supervisiona: permissoes["pdv-supervisao"].approve,
      senha: estadoDaSenha(senha, agora), senhaDefinidaEm: senha?.atualizadoEm ?? null,
      // Até a própria pessoa trocar a senha: quem gerou o código pode tê-la escolhido (R-A1-12).
      senhaPorCodigo: porCodigo.get(p.id) ?? null,
    };
  });
}

/** Quem tem a senha atual vinda de um código (o último evento de senha da pessoa é o uso do código): quando e quem gerou. */
async function senhasDefinidasPorCodigo(pessoaIds: string[]) {
  const eventos = pessoaIds.length
    ? await prisma.pdvEvento.findMany({
      where: { operadorId: { in: pessoaIds }, tipo: { in: ["CODIGO_SENHA_USADO", "SENHA_DEFINIDA"] } },
      orderBy: { em: "desc" }, select: { operadorId: true, tipo: true, em: true, depois: true },
    })
    : [];
  const resultado = new Map<string, { em: Date; geradoPorId: string | null }>();
  const vistas = new Set<string>();
  for (const e of eventos) {
    if (!e.operadorId || vistas.has(e.operadorId)) continue;
    vistas.add(e.operadorId);
    if (e.tipo === "CODIGO_SENHA_USADO") resultado.set(e.operadorId, { em: e.em, geradoPorId: (e.depois as { geradoPor?: string } | null)?.geradoPor ?? null });
  }
  return resultado;
}

/** Contas ativas do ERP que ainda não estão ligadas a uma pessoa: para "vincular conta do ERP". */
export async function contasParaVincular(autor: Autor) {
  await exigirGestor(autor);
  const ligadas = new Set((await prisma.pdvPessoa.findMany({ where: { usuarioErpId: { not: null } }, select: { usuarioErpId: true } })).map((p) => p.usuarioErpId));
  return (await ponte().usuariosAtivos()).filter((u) => !ligadas.has(u.id)).map((u) => ({ id: u.id, nome: u.nome }));
}

async function papelValido(papelId: string | null | undefined) {
  if (!papelId) return null;
  const papel = await prisma.pdvPapel.findUnique({ where: { id: papelId }, select: { id: true, ativo: true } });
  if (!papel?.ativo) throw invalido("Papel inexistente ou desativado.");
  return papel.id;
}

/** Releitura de uma criação já feita com este clientId: reenviar não cria duas pessoas. */
async function criadaAntes(clientId: string) {
  const evento = await prisma.pdvEvento.findUnique({ where: { chave: chaveDoEvento(clientId) }, select: { tipo: true, depois: true } });
  if (evento && evento.tipo !== "PESSOA_CRIADA") throw conflito("Este envio já foi usado em outra operação.");
  const id = (evento?.depois as { pessoa?: string } | null)?.pessoa;
  return id ? prisma.pdvPessoa.findUnique({ where: { id }, select: { id: true, nome: true } }) : null;
}

type NovaPessoa = { clientId: string; nome: string; papelId?: string | null; usuarioErpId?: string | null };

/** Pessoa só do PDV (sem conta do ERP) ou ligada a uma conta do ERP. Sempre com id novo: o código não supõe ids iguais. */
export async function criarPessoa(dados: NovaPessoa, autor: Autor) {
  await exigirGestor(autor);
  const repetida = await criadaAntes(dados.clientId);
  if (repetida) return repetida;
  const papelId = await papelValido(dados.papelId);
  await exigirAlcance(autor, permissoesEfetivas(await papelParaCalculo(papelId), {}));
  let nome = dados.nome.trim();
  if (dados.usuarioErpId) {
    const conta = await ponte().usuario(dados.usuarioErpId);
    if (!conta?.ativo) throw invalido("Conta do ERP inexistente ou desligada.");
    if (await prisma.pdvPessoa.findUnique({ where: { usuarioErpId: conta.id }, select: { id: true } })) throw conflito("Esta conta do ERP já está ligada a uma pessoa do PDV.");
    nome ||= conta.nome;
  }
  if (!nome) throw invalido("Informe o nome.");
  let id: string;
  try {
    id = await prisma.$transaction(async (tx) => {
    const criada = await tx.pdvPessoa.create({
      data: { nome, papelId, usuarioErpId: dados.usuarioErpId ?? null, origem: dados.usuarioErpId ? "VINCULO_ERP" : "PDV", criadoPorId: autor.userId },
      select: { id: true },
    });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "PESSOA_CRIADA",
      depois: { pessoa: criada.id, nome, papelId, contaDoErp: dados.usuarioErpId ?? null },
    });
    return criada.id;
    });
  } catch (erro) {
    if (!violouUnico(erro)) throw erro;
    // Corrida: o mesmo envio entrou duas vezes, ou a conta foi ligada por outro gestor ao mesmo tempo.
    const repetidaAgora = await criadaAntes(dados.clientId);
    if (repetidaAgora) return repetidaAgora;
    throw conflito("Esta conta do ERP já está ligada a uma pessoa do PDV.");
  }
  await auditar(autor, { acao: "PDV_PESSOA_CRIADA", entidade: "PdvPessoa", entidadeId: id, depois: { nome, papelId, contaDoErp: dados.usuarioErpId ?? null } });
  return { id, nome };
}

type Alteracao = { clientId: string; nome?: string; papelId?: string | null; ajustes?: Partial<Record<ChavePdv, Acoes | null>> };

async function gravarAjustes(tx: Tx, pessoaId: string, ajustes: Alteracao["ajustes"]) {
  for (const chave of CHAVES_PDV) {
    if (!ajustes || !(chave in ajustes)) continue;
    const acoes = ajustes[chave];
    // null tira o ajuste (volta a valer o papel); um ajuste com tudo falso bloqueia a chave.
    if (acoes === null || acoes === undefined) {
      await tx.pdvPessoaPermissao.deleteMany({ where: { pessoaId, chave } });
    } else {
      const linha = linhaDasAcoes(normalizar(acoes));
      await tx.pdvPessoaPermissao.upsert({ where: { pessoaId_chave: { pessoaId, chave } }, update: linha, create: { pessoaId, chave, ...linha } });
    }
  }
}

/** Nome, papel e ajustes individuais. */
export async function alterarPessoa(pessoaId: string, dados: Alteracao, autor: Autor) {
  await exigirGestor(autor);
  naoEmSiMesmo(pessoaId, autor);
  if (await jaGravado(dados.clientId)) return { ok: true };
  const antes = await prisma.pdvPessoa.findUnique({ where: { id: pessoaId }, include: { permissoes: true } });
  if (!antes) throw naoEncontrado("Pessoa");
  const papelId = dados.papelId === undefined ? antes.papelId : await papelValido(dados.papelId);
  const ajustesDepois: Partial<Record<ChavePdv, Acoes>> = Object.fromEntries(antes.permissoes.map((l) => [l.chave, acoesDaLinha(l)]));
  for (const chave of CHAVES_PDV) {
    if (!dados.ajustes || !(chave in dados.ajustes)) continue;
    const acoes = dados.ajustes[chave];
    if (acoes) ajustesDepois[chave] = normalizar(acoes);
    else delete ajustesDepois[chave];
  }
  await exigirAlcance(autor, await permissoesGravadas(pessoaId), permissoesEfetivas(await papelParaCalculo(papelId), ajustesDepois));
  const nome = dados.nome?.trim() || antes.nome;
  const mudouPapel = papelId !== antes.papelId || Boolean(dados.ajustes && Object.keys(dados.ajustes).length);
  await prisma.$transaction(async (tx) => {
    await tx.pdvPessoa.update({ where: { id: pessoaId }, data: { nome, papelId } });
    await gravarAjustes(tx, pessoaId, dados.ajustes);
    const ajustesAntes = Object.fromEntries(antes.permissoes.map((l) => [l.chave, acoesDaLinha(l)]));
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: mudouPapel ? "PAPEL_ALTERADO" : "PESSOA_ALTERADA",
      antes: { pessoa: pessoaId, nome: antes.nome, papelId: antes.papelId, ajustes: ajustesAntes },
      depois: { pessoa: pessoaId, nome, papelId, ajustes: dados.ajustes ?? {} } as Prisma.InputJsonValue,
    });
  });
  await auditar(autor, { acao: mudouPapel ? "PDV_PAPEL_ALTERADO" : "PDV_PESSOA_ALTERADA", entidade: "PdvPessoa", entidadeId: pessoaId, depois: { nome, papelId, ajustes: dados.ajustes ?? {} } });
  return { ok: true };
}

/** Desligar: a pessoa some da grade, a identificação dela acaba e ela não autoriza mais nada. Religar devolve. */
export async function desligarOuReligar(pessoaId: string, acao: "desligar" | "religar", dados: { clientId: string; motivo: string }, autor: Autor) {
  await exigirGestor(autor);
  naoEmSiMesmo(pessoaId, autor);
  const antes = await prisma.pdvPessoa.findUnique({ where: { id: pessoaId }, select: { ativo: true } });
  if (!antes) throw naoEncontrado("Pessoa");
  await exigirAlcance(autor, await permissoesGravadas(pessoaId));
  const desligar = acao === "desligar";
  if (antes.ativo !== desligar) return { ok: true }; // já está como pedido
  const agora = new Date();
  const mudou = await prisma.$transaction(async (tx) => {
    // Só grava se ainda está no estado lido: dois "desligar" ao mesmo tempo deixam um evento só.
    const { count } = await tx.pdvPessoa.updateMany({
      where: { id: pessoaId, ativo: desligar },
      data: desligar
        ? { ativo: false, desativadaEm: agora, desativadaPorId: autor.userId, motivoDesativacao: dados.motivo }
        : { ativo: true, desativadaEm: null, desativadaPorId: null, motivoDesativacao: null },
    });
    if (count !== 1) return false;
    if (desligar) {
      await tx.pdvIdentificacao.updateMany({ where: { operadorId: pessoaId, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "PESSOA_OU_SENHA_INATIVA" } });
      await tx.pdvCodigoSenha.updateMany({ where: { pessoaId, usadoEm: null, canceladoEm: null }, data: { canceladoEm: agora } });
    }
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: desligar ? "PESSOA_DESLIGADA" : "PESSOA_RELIGADA", motivo: dados.motivo, depois: { pessoa: pessoaId },
    });
    return true;
  });
  if (!mudou) return { ok: true };
  await auditar(autor, { acao: desligar ? "PDV_PESSOA_DESLIGADA" : "PDV_PESSOA_RELIGADA", entidade: "PdvPessoa", entidadeId: pessoaId, depois: { motivo: dados.motivo } });
  return { ok: true };
}
