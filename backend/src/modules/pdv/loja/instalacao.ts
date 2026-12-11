// Primeira instalação do servidor da loja e comando de emergência (A3, plano §3.2). Só o programa de linha de comando
// do servidor chama isto: nenhuma rota. A loja não tem ERP, então os papéis nascem daqui e a primeira senha de quem
// aprova ou administra só sai por código gerado neste computador.
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";

import { prisma } from "../../../config/database.js";
import { codigoParaMostrar, gerarCodigo, hashDe, VALIDADE_CODIGO_MS } from "../aparelho.service.js";
import { ORIGEM_DA_LOJA, VALIDADE_CODIGO_SENHA_MS } from "../codigo-senha.service.js";
import { registrarEvento } from "../evento.service.js";
import { conflito, invalido, naoEncontrado, type Autor } from "../pdv.erros.js";
import { linhaDasAcoes, normalizar, type Acoes, type ChavePdv } from "../permissoes.js";
import { temPermissao } from "../pessoas.service.js";
import { registrarNaTrilha } from "../trilha.service.js";

type Tx = Prisma.TransactionClient;
type Papel = { nome: string; descricao: string; tudo: boolean; permissoes: Partial<Record<ChavePdv, Partial<Acoes>>> };

const OPERAR: Partial<Acoes> = { view: true, create: true, edit: true, delete: true };
const TOTAL: Partial<Acoes> = { admin: true };
const VER: Partial<Acoes> = { view: true };

export const PAPEIS_DA_LOJA: Papel[] = [
  { nome: "Administrador", descricao: "Tudo, inclusive o fiscal.", tudo: true, permissoes: {} },
  { nome: "Gerente", descricao: "Vende, confere caixa, autoriza e cadastra. Sem o fiscal.", tudo: false, permissoes: { pdv: TOTAL, "pdv-turno": TOTAL, "pdv-supervisao": TOTAL, "pdv-cadastros": TOTAL, "pdv-relatorios": VER } },
  { nome: "Caixa", descricao: "Vende, recebe e opera o próprio caixa.", tudo: false, permissoes: { pdv: OPERAR, "pdv-turno": OPERAR } },
  { nome: "Atendente", descricao: "Lança e fecha contas.", tudo: false, permissoes: { pdv: OPERAR } },
];

const NOME_DO_TERMINAL = "Caixa";
const MINIMO_DO_NOME = 2;
const MAXIMO_DO_NOME = 80;

/** Quem faz é o servidor, sem pessoa logada: o evento leva a pessoa a quem a ação se refere. */
const autorDoServidor = (pessoaId: string): Autor => ({ userId: pessoaId, ipAddress: null, userAgent: "comando do servidor da loja", forma: "SENHA_PDV" });

const comparar = (nome: string) => nome.trim().toLocaleLowerCase("pt-BR");

function validarNomes(nomes: string[]) {
  const limpos = nomes.map((n) => n.trim().replace(/\s+/g, " "));
  const validos = limpos.length === 2 && limpos.every((n) => n.length >= MINIMO_DO_NOME && n.length <= MAXIMO_DO_NOME);
  if (!validos || comparar(limpos[0]) === comparar(limpos[1])) throw invalido("Informe dois gestores, com nomes diferentes.");
  return limpos;
}

/** Quem administra os cadastros, ativo ou não: papel com tudo, papel que administra ou ajuste individual. */
const EH_GESTOR: Prisma.PdvPessoaWhereInput = {
  OR: [
    { papel: { tudo: true } },
    { papel: { permissoes: { some: { chave: "pdv-cadastros", administrar: true } } } },
    { permissoes: { some: { chave: "pdv-cadastros", administrar: true } } },
  ],
};

/** Cria o papel que falta; o que já existe fica como o gestor o deixou. */
async function criarPapeis(tx: Tx) {
  const ids = new Map<string, string>();
  for (const papel of PAPEIS_DA_LOJA) {
    const salvo = await tx.pdvPapel.upsert({
      where: { nome: papel.nome }, update: {},
      create: {
        nome: papel.nome, descricao: papel.descricao, tudo: papel.tudo,
        permissoes: { create: Object.entries(papel.permissoes).map(([chave, acoes]) => ({ chave, ...linhaDasAcoes(normalizar(acoes)) })) },
      },
    });
    ids.set(papel.nome, salvo.id);
  }
  return ids;
}

async function criarCodigoDeSenha(tx: Tx, pessoaId: string, agora: Date) {
  const codigo = gerarCodigo();
  await tx.pdvCodigoSenha.updateMany({ where: { pessoaId, usadoEm: null, canceladoEm: null }, data: { canceladoEm: agora } });
  const novo = await tx.pdvCodigoSenha.create({
    data: { pessoaId, codigoHash: hashDe(codigo), criadoPorId: ORIGEM_DA_LOJA, expiraEm: new Date(agora.getTime() + VALIDADE_CODIGO_SENHA_MS) },
  });
  await registrarEvento(tx, autorDoServidor(pessoaId), { chave: `codigo-senha:${novo.id}:gerado`, tipo: "CODIGO_SENHA_GERADO", depois: { pessoa: pessoaId, origem: ORIGEM_DA_LOJA } });
  return codigoParaMostrar(codigo);
}

async function criarPareamento(tx: Tx, terminalId: string, pessoaId: string, agora: Date) {
  const codigo = gerarCodigo();
  await tx.pdvPareamento.updateMany({ where: { terminalId, usadoEm: null, canceladoEm: null }, data: { canceladoEm: agora } });
  const novo = await tx.pdvPareamento.create({
    data: { terminalId, codigoHash: hashDe(codigo), criadoPorId: pessoaId, expiraEm: new Date(agora.getTime() + VALIDADE_CODIGO_MS) },
  });
  await registrarEvento(tx, autorDoServidor(pessoaId), { chave: `pareamento:${novo.id}:gerado`, tipo: "PAREAMENTO_GERADO", terminalId, motivo: "Comando no servidor da loja" });
  return codigoParaMostrar(codigo);
}

/** Dois gestores, o terminal do caixa e os códigos, tudo ou nada. Recusa se o PDV já tiver gestor. */
export async function instalar(nomes: string[], agora = new Date()) {
  const [primeiro, segundo] = validarNomes(nomes);
  return prisma.$transaction(async (tx) => {
    // Duas instalações ao mesmo tempo: a segunda espera e já encontra o gestor.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-instalacao'))`;
    if (await tx.pdvPessoa.count({ where: EH_GESTOR })) {
      throw conflito("Este PDV já tem gestor: a instalação não roda de novo. Para senha perdida, use o comando de emergência.");
    }
    const papeis = await criarPapeis(tx);
    const gestores: Array<{ pessoaId: string; nome: string; codigo: string }> = [];
    for (const nome of [primeiro, segundo]) {
      const pessoa = await tx.pdvPessoa.create({ data: { nome, papelId: papeis.get("Administrador"), origem: "PDV" } });
      await registrarEvento(tx, autorDoServidor(pessoa.id), { chave: `pessoa:${pessoa.id}:instalacao`, tipo: "PESSOA_CRIADA", depois: { pessoa: pessoa.id } });
      gestores.push({ pessoaId: pessoa.id, nome, codigo: await criarCodigoDeSenha(tx, pessoa.id, agora) });
    }
    // O ponto de caixa principal já nasce com o banco.
    const ponto = await tx.pdvPontoCaixa.findFirstOrThrow({ where: { ativo: true }, orderBy: { createdAt: "asc" } });
    const terminal = await tx.pdvTerminal.upsert({
      where: { nome: NOME_DO_TERMINAL }, update: {}, create: { nome: NOME_DO_TERMINAL, tipo: "CAIXA", pontoCaixaId: ponto.id },
    });
    const pareamento = { codigo: await criarPareamento(tx, terminal.id, gestores[0].pessoaId, agora), terminal: terminal.nome };
    await registrarNaTrilha(tx, autorDoServidor(""), {
      acao: "PDV_LOJA_INSTALADA", entidade: "PdvPessoa", depois: { gestores: gestores.map((g) => g.pessoaId), terminal: terminal.id },
    });
    return { gestores, pareamento, expiraEm: new Date(agora.getTime() + VALIDADE_CODIGO_SENHA_MS) };
  });
}

/** Gestores ativos, para a emergência e para o pareamento de socorro. */
async function gestoresAtivos() {
  const lidos = await prisma.pdvPessoa.findMany({ where: { ativo: true }, select: { id: true, nome: true }, orderBy: [{ criadoEm: "asc" }, { id: "asc" }] });
  const pode = await Promise.all(lidos.map((p) => temPermissao(p.id, "pdv-cadastros", "admin")));
  return lidos.filter((_, i) => pode[i]);
}

/**
 * Senha esquecida ou bloqueada: apaga a senha de um gestor que já existe e gera o código para ele escolher outra.
 * Não cria gestor nem dá poder a ninguém.
 */
export async function codigoDeEmergencia(nomeOuId: string, agora = new Date()) {
  const gestores = await gestoresAtivos();
  const achados = gestores.filter((g) => g.id === nomeOuId || comparar(g.nome) === comparar(nomeOuId));
  if (achados.length !== 1) {
    const lista = gestores.map((g) => `${g.nome} (${g.id})`).join(", ") || "nenhum";
    throw invalido(`Informe um gestor ativo, pelo nome ou pelo código entre parênteses. Gestores: ${lista}.`);
  }
  const [gestor] = achados;
  // Antes de apagar: sem "vender" o nome não aparece na tela e o código não serve, e ele ficaria sem senha nenhuma.
  if (!(await temPermissao(gestor.id, "pdv", "create"))) {
    throw conflito(`${gestor.nome} não vende no PDV, e sem isso o código não pode ser usado. Peça a outro gestor para dar essa permissão primeiro.`);
  }
  const codigo = await prisma.$transaction(async (tx) => {
    const apagadas = await tx.pdvSenha.deleteMany({ where: { pessoaId: gestor.id } });
    await tx.pdvIdentificacao.updateMany({ where: { operadorId: gestor.id, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "SENHA_BLOQUEADA" } });
    if (apagadas.count) {
      await registrarEvento(tx, autorDoServidor(gestor.id), {
        chave: `senha:${gestor.id}:zerar:${randomUUID()}`, tipo: "SENHA_ZERADA", motivo: "Comando de emergência no servidor", depois: { pessoa: gestor.id },
      });
    }
    const novo = await criarCodigoDeSenha(tx, gestor.id, agora);
    await registrarNaTrilha(tx, autorDoServidor(""), { acao: "PDV_CODIGO_DE_EMERGENCIA", entidade: "PdvSenha", entidadeId: gestor.id });
    return novo;
  });
  return { pessoa: gestor.nome, codigo, expiraEm: new Date(agora.getTime() + VALIDADE_CODIGO_SENHA_MS) };
}

/** Quando o código da instalação venceu ou todos os aparelhos se perderam: pareia um novo no terminal do caixa. */
export async function codigoDePareamento(agora = new Date()) {
  const [gestor] = await gestoresAtivos();
  if (!gestor) throw conflito("Ainda não há gestor: rode a instalação.");
  const terminal = await prisma.pdvTerminal.findFirst({ where: { ativo: true, tipo: "CAIXA" }, orderBy: { createdAt: "asc" } });
  if (!terminal) throw naoEncontrado("Terminal de caixa ativo");
  const codigo = await prisma.$transaction(async (tx) => {
    const novo = await criarPareamento(tx, terminal.id, gestor.id, agora);
    await registrarNaTrilha(tx, autorDoServidor(""), { acao: "PDV_PAREAMENTO_PELO_SERVIDOR", entidade: "PdvTerminal", entidadeId: terminal.id });
    return novo;
  });
  return { codigo, terminal: terminal.nome, expiraEm: new Date(agora.getTime() + VALIDADE_CODIGO_MS) };
}
