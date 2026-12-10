// Código de cadastro de senha (A1 §8.4, D-A1-12): a primeira senha do PDV sem o ERP. O gestor gera o código para
// uma pessoa; ela toca no próprio nome na grade do aparelho, digita o código e escolhe a senha. O desenho é o do
// pareamento: 8 caracteres, uso único, 10 minutos, só o hash no banco, e um código novo cancela o anterior.
// O risco que fica (R-A1-12) é o gestor usar o código ele mesmo. Contenções: o código só vale para a pessoa para
// quem foi gerado; ninguém gera código para si; pessoa que já tem senha não recebe código (o gestor zera antes, e
// isso fica na trilha); teto de erros por aparelho; eventos de quem gerou e onde foi usado; e um aviso à pessoa na
// primeira identificação depois do uso.
import { randomUUID } from "node:crypto";

import bcrypt from "bcryptjs";

import { prisma } from "../../config/database.js";
import { codigoParaMostrar, gerarCodigo, hashDe, normalizarCodigo, type AparelhoAutenticado } from "./aparelho.service.js";
import { registrarEvento } from "./evento.service.js";
import { ponte } from "./erp/ponte.js";
import { devolverTentativaDeCodigoSenha, reservarTentativaDeCodigoSenha } from "./pareamento.limite.js";
import { conflito, ErroDoPdv, naoEncontrado, violouUnico, type Autor, type SessaoDoAutor } from "./pdv.erros.js";
import { ativoEfetivo, pessoa, temPermissao } from "./pessoas.service.js";
import { CUSTO_BCRYPT, validarFormato } from "./senha.service.js";
import { auditar } from "./trilha.service.js";

export const VALIDADE_CODIGO_SENHA_MS = 10 * 60 * 1000;
export const CODIGO_SENHA_NEGADO = "Código inválido, vencido ou já usado. Peça um código novo ao gestor.";
export const CODIGO_SENHA_EXCESSO = "Códigos errados demais neste aparelho. Espere 10 minutos e peça um código novo ao gestor.";

type Origem = { ip: string | null; navegador: string };

/**
 * Autor dos códigos gerados pelo comando do servidor da loja (instalação e emergência). Nunca é o id de uma pessoa:
 * o que a gestão gera leva sempre o id de quem gerou.
 */
export const ORIGEM_DA_LOJA = "servidor-da-loja";

/**
 * Quem aprova ou administra no PDV não recebe código: com ele, um gestor sozinho criaria uma "segunda pessoa" que
 * confere o próprio caixa ou autoriza o próprio desconto (R-A1-12). Essa pessoa define a senha pelo ERP; ou recebe o
 * código antes, e os poderes depois, por quem administra (o que fica na trilha).
 */
async function temPoderDeAprovar(pessoaId: string) {
  const [supervisiona, confere, administra] = await Promise.all([
    temPermissao(pessoaId, "pdv-supervisao", "approve"), temPermissao(pessoaId, "pdv-turno", "approve"), temPermissao(pessoaId, "pdv-cadastros", "admin"),
  ]);
  return supervisiona || confere || administra;
}
const comPoder = () => `Quem aprova ou administra no PDV define a senha ${ponte().temErp ? "pelo ERP" : "com o comando de emergência, no servidor da loja (só para gestores)"}. Para usar código, dê esses poderes só depois de a pessoa entrar.`;

/** Gerar outro código para a mesma pessoa cancela o anterior. O código só aparece nesta resposta. */
export async function gerarCodigoDeSenha(pessoaId: string, autor: Autor, agora = new Date()) {
  if (!(await temPermissao(autor.userId, "pdv-cadastros", "admin"))) {
    throw new ErroDoPdv(403, "Só quem administra os cadastros do PDV gera código de cadastro de senha.");
  }
  if (pessoaId === autor.userId) throw new ErroDoPdv(403, "Ninguém gera código de cadastro de senha para si mesmo.");
  const alvo = await pessoa(pessoaId);
  if (!alvo) throw naoEncontrado("Pessoa do PDV");
  if (!(await ativoEfetivo(alvo))) throw conflito("Esta pessoa está desligada. Religue antes de gerar o código.");
  if (!(await temPermissao(pessoaId, "pdv", "create"))) throw conflito("Esta pessoa não lança no PDV. Dê a ela um papel que venda antes de gerar o código.");
  if (await temPoderDeAprovar(pessoaId)) throw conflito(comPoder());
  if (await prisma.pdvSenha.findUnique({ where: { pessoaId }, select: { pessoaId: true } })) {
    throw conflito("Esta pessoa já tem senha do PDV. Para ela escolher outra, zere a senha antes.");
  }
  const codigo = gerarCodigo();
  const expiraEm = new Date(agora.getTime() + VALIDADE_CODIGO_SENHA_MS);
  const criado = await prisma.$transaction(async (tx) => {
    await tx.pdvCodigoSenha.updateMany({ where: { pessoaId, usadoEm: null, canceladoEm: null }, data: { canceladoEm: agora } });
    const novo = await tx.pdvCodigoSenha.create({ data: { pessoaId, codigoHash: hashDe(codigo), criadoPorId: autor.userId, expiraEm } });
    await registrarEvento(tx, autor, { chave: `codigo-senha:${novo.id}:gerado`, tipo: "CODIGO_SENHA_GERADO", depois: { pessoa: pessoaId } });
    return novo;
  });
  await auditar(autor, { acao: "PDV_CODIGO_SENHA_GERADO", entidade: "PdvCodigoSenha", entidadeId: criado.id, depois: { pessoa: pessoaId } });
  return { codigo: codigoParaMostrar(codigo), expiraEm, pessoa: alvo.nome };
}

const autorNoAparelho = (aparelho: AparelhoAutenticado, origem: Origem, pessoaId: string, sessao: SessaoDoAutor | null): Autor => ({
  userId: pessoaId, ipAddress: origem.ip, userAgent: origem.navegador, forma: "SENHA_PDV", contaLogadaId: null, aparelhoId: aparelho.id, sessao,
});

type UsoDoCodigo = { pessoaId: string; codigo: string; senha: string };

/**
 * A pessoa, na própria entrada da grade, digita o código e escolhe a senha. Não identifica: depois disso ela entra
 * com nome e senha, como todo mundo. Senha fraca é recusada antes de gastar o código.
 */
export async function usarCodigoDeSenha(aparelho: AparelhoAutenticado, sessao: SessaoDoAutor | null, dados: UsoDoCodigo, origem: Origem, agora = new Date()) {
  validarFormato(dados.senha);
  // Reservada antes de qualquer consulta: pedidos simultâneos não passam do teto nem enchem a trilha de falhas.
  const momento = agora.getTime();
  if (!reservarTentativaDeCodigoSenha(aparelho.id, momento)) throw new ErroDoPdv(429, CODIGO_SENHA_EXCESSO);
  const [registro, quem] = await Promise.all([
    prisma.pdvCodigoSenha.findUnique({ where: { codigoHash: hashDe(normalizarCodigo(dados.codigo)) } }),
    pessoa(dados.pessoaId),
  ]);
  // O código só vale na entrada de quem o recebeu: o de outra pessoa conta como erro, igual a um inventado.
  const valido = registro && quem && registro.pessoaId === quem.id && !registro.usadoEm && !registro.canceladoEm && registro.expiraEm > agora;
  if (!valido) {
    if (quem) {
      await registrarEvento(prisma, autorNoAparelho(aparelho, origem, quem.id, sessao), {
        chave: `codigo-senha:falha:${randomUUID()}`, tipo: "CODIGO_SENHA_FALHOU",
        depois: { pessoa: quem.id },
      });
    }
    throw new ErroDoPdv(403, CODIGO_SENHA_NEGADO);
  }
  devolverTentativaDeCodigoSenha(aparelho.id, momento);
  if (!(await ativoEfetivo(quem)) || !(await temPermissao(quem.id, "pdv", "create"))) {
    throw new ErroDoPdv(403, "Esta pessoa não pode lançar neste PDV. Fale com o gestor.");
  }
  // Os poderes podem ter mudado depois de o código ser gerado. Só o código do próprio servidor da loja, onde não há
  // ERP para definir a senha, vale para quem aprova ou administra.
  const doServidorDaLoja = !ponte().temErp && registro.criadoPorId === ORIGEM_DA_LOJA;
  if (!doServidorDaLoja && (await temPoderDeAprovar(quem.id))) throw conflito(comPoder());
  const senhaHash = await bcrypt.hash(dados.senha, CUSTO_BCRYPT);
  const autor = autorNoAparelho(aparelho, origem, quem.id, sessao);
  try {
    await prisma.$transaction(async (tx) => {
      // Uso único mesmo com dois aparelhos ao mesmo tempo: só um marca como usado.
      const marcado = await tx.pdvCodigoSenha.updateMany({
        where: { id: registro.id, usadoEm: null, canceladoEm: null }, data: { usadoEm: agora, usadoNoAparelhoId: aparelho.id },
      });
      if (marcado.count !== 1) throw new ErroDoPdv(403, CODIGO_SENHA_NEGADO);
      // Quem já tem senha (definida no ERP depois do código) não a troca por código.
      await tx.pdvSenha.create({ data: { pessoaId: quem.id, senhaHash } });
      await registrarEvento(tx, autor, {
        chave: `codigo-senha:${registro.id}:usado`, tipo: "CODIGO_SENHA_USADO",
        depois: { pessoa: quem.id, geradoPor: registro.criadoPorId, aparelho: aparelho.id },
      });
    });
  } catch (erro) {
    if (violouUnico(erro)) throw conflito("Esta pessoa já tem senha do PDV. Entre com ela, ou peça ao gestor para zerar.");
    throw erro;
  }
  await auditar(autor, { acao: "PDV_SENHA_DEFINIDA_POR_CODIGO", entidade: "PdvSenha", entidadeId: quem.id, depois: { aparelho: aparelho.id } });
  return { ok: true, nome: quem.nome };
}

/**
 * O aviso da primeira identificação depois de a senha ser definida por código: quando e em que aparelho. Null se a
 * senha não veio de código, ou se a pessoa já se identificou depois disso. Chamada antes de gravar a identificação.
 */
export async function avisoDeSenhaPorCodigo(pessoaId: string) {
  const uso = await prisma.pdvEvento.findFirst({
    where: { operadorId: pessoaId, tipo: "CODIGO_SENHA_USADO" }, orderBy: { em: "desc" }, select: { em: true, aparelhoId: true },
  });
  if (!uso) return null;
  // Senha trocada ou definida depois do código: o aviso já não descreve a senha atual.
  const depois = await prisma.pdvEvento.findFirst({
    where: { operadorId: pessoaId, em: { gt: uso.em }, tipo: { in: ["IDENTIFICACAO", "SENHA_DEFINIDA"] } }, select: { id: true },
  });
  if (depois) return null;
  const aparelho = uso.aparelhoId ? await prisma.pdvAparelho.findUnique({ where: { id: uso.aparelhoId }, select: { nome: true } }) : null;
  return { definidaEm: uso.em, aparelho: aparelho?.nome ?? null };
}
