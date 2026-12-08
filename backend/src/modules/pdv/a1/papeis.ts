// Script de papéis e permissões da A1 (docs/PDV_A1_SEPARACAO_PLANO.md §6.4): copia para o PDV o que cada pessoa pode
// hoje no ERP, sem mudar o que ninguém pode. A regra do ERP vem pela ponte (as funções do próprio ERP), não de uma
// segunda cópia em SQL. Idempotente; só grava com `aplicar`. Nunca lê nem imprime senha ou hash.
import type { Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { ponte, type PerfilErp } from "../erp/ponte.js";
import {
  acoesDaLinha, CHAVES_PDV, linhaDasAcoes, mesmasAcoes, normalizar, permissoesEfetivas, type Acoes, type ChavePdv,
  type MapaDePermissoes, type PapelParaCalculo,
} from "../permissoes.js";

/** Um papel do PDV por perfil do ERP. */
export const PAPEL_DO_PERFIL: Record<string, string> = {
  ADMIN: "Administrador",
  GESTAO_COMPLETA: "Gestão completa",
  ESTOQUISTA: "Estoquista",
  VISUALIZACAO: "Visualização",
};

const nomeDoPapel = (perfil: string) => PAPEL_DO_PERFIL[perfil] ?? perfil;
const temAlgumaPermissao = (mapa: MapaDePermissoes) => CHAVES_PDV.some((chave) => mapa[chave].view);

export type Ajuste = { pessoaId: string; chave: ChavePdv; acoes: Acoes };

export type Plano = {
  papeis: Array<{ nome: string; tudo: boolean; permissoes: Partial<Record<ChavePdv, Acoes>> }>;
  pessoasNovas: Array<{ id: string; nome: string }>;
  papelDaPessoa: Array<{ pessoaId: string; papel: string }>;
  ajustesGravar: Ajuste[];
  ajustesTirar: Array<{ pessoaId: string; chave: ChavePdv }>;
};

type PessoaComVinculo = { id: string; usuarioErpId: string; papelNome: string | null };

function papelDoPerfil(perfil: PerfilErp): Plano["papeis"][number] {
  // Papel com `tudo` não precisa de linhas: tem tudo. Os demais guardam só as chaves com alguma ação.
  const permissoes = perfil.tudo ? {} : Object.fromEntries(CHAVES_PDV
    .map((chave) => [chave, normalizar(perfil.permissoes[chave])] as const)
    .filter(([, acoes]) => acoes.view));
  return { nome: nomeDoPapel(perfil.perfil), tudo: perfil.tudo, permissoes };
}

/** Os ajustes que fazem o efetivo do PDV igualar o do ERP: só nas chaves em que o papel dá outra coisa. */
export function ajustesNecessarios(papel: PapelParaCalculo, efetivoErp: MapaDePermissoes): Partial<Record<ChavePdv, Acoes>> {
  if (papel.tudo) return {};
  const doPapel = permissoesEfetivas(papel, {});
  return Object.fromEntries(CHAVES_PDV
    .filter((chave) => !mesmasAcoes(doPapel[chave], normalizar(efetivoErp[chave])))
    .map((chave) => [chave, normalizar(efetivoErp[chave])]));
}

/** `soIds` restringe a algumas pessoas/usuários (os testes, que dividem o banco com outros); sem ele, todos. */
export type Recorte = { soIds?: string[] };

async function pessoasComVinculo({ soIds }: Recorte = {}): Promise<PessoaComVinculo[]> {
  const pessoas = await prisma.pdvPessoa.findMany({
    where: { usuarioErpId: soIds ? { in: soIds } : { not: null } }, select: { id: true, usuarioErpId: true, papel: { select: { nome: true } } }, orderBy: { id: "asc" },
  });
  return pessoas.map((p) => ({ id: p.id, usuarioErpId: p.usuarioErpId!, papelNome: p.papel?.nome ?? null }));
}

/** O que o script faria. Não grava nada. */
export async function planejar(recorte: Recorte = {}): Promise<Plano> {
  const erp = ponte();
  const papeis = (await erp.perfisDoErp()).map(papelDoPerfil);
  const papelPorNome = new Map(papeis.map((p) => [p.nome, p]));
  const pessoas = await pessoasComVinculo(recorte);
  const vinculados = new Set(pessoas.map((p) => p.usuarioErpId));
  const idsUsados = new Set((await prisma.pdvPessoa.findMany({ select: { id: true } })).map((p) => p.id));

  // Usuário ativo com alguma permissão do PDV que ainda não é pessoa (D-A1-1): mesmo id, sem passar por cima de ninguém.
  const pessoasNovas: Plano["pessoasNovas"] = [];
  for (const u of await erp.usuariosAtivos()) {
    if (recorte.soIds && !recorte.soIds.includes(u.id)) continue;
    if (vinculados.has(u.id) || idsUsados.has(u.id)) continue;
    const doErp = await erp.permissoesDoErp(u.id);
    if (doErp && temAlgumaPermissao(doErp.permissoes)) pessoasNovas.push({ id: u.id, nome: u.nome });
  }

  const todas = [...pessoas, ...pessoasNovas.map((p) => ({ id: p.id, usuarioErpId: p.id, papelNome: null }))];
  const ajustesAtuais = await prisma.pdvPessoaPermissao.findMany({ where: { pessoaId: { in: todas.map((p) => p.id) } } });
  const papelDaPessoa: Plano["papelDaPessoa"] = [];
  const ajustesGravar: Ajuste[] = [];
  const ajustesTirar: Plano["ajustesTirar"] = [];
  for (const pessoa of todas) {
    const doErp = await erp.permissoesDoErp(pessoa.usuarioErpId);
    if (!doErp) continue; // usuário apagado do ERP: a pessoa fica como está
    const papel = papelPorNome.get(nomeDoPapel(doErp.perfil));
    if (!papel) continue;
    if (pessoa.papelNome !== papel.nome) papelDaPessoa.push({ pessoaId: pessoa.id, papel: papel.nome });
    const desejados = ajustesNecessarios(papel, doErp.permissoes);
    const atuais = ajustesAtuais.filter((a) => a.pessoaId === pessoa.id);
    for (const chave of CHAVES_PDV) {
      const desejado = desejados[chave];
      const atual = atuais.find((a) => a.chave === chave);
      if (desejado && !(atual && mesmasAcoes(acoesDaLinha(atual), desejado))) ajustesGravar.push({ pessoaId: pessoa.id, chave, acoes: desejado });
      if (!desejado && atual) ajustesTirar.push({ pessoaId: pessoa.id, chave });
    }
  }
  return { papeis, pessoasNovas, papelDaPessoa, ajustesGravar, ajustesTirar };
}

async function gravarPapel(tx: Prisma.TransactionClient, papel: Plano["papeis"][number]) {
  const salvo = await tx.pdvPapel.upsert({
    where: { nome: papel.nome }, update: { tudo: papel.tudo, ativo: true }, create: { nome: papel.nome, tudo: papel.tudo },
  });
  for (const chave of CHAVES_PDV) {
    const acoes = papel.permissoes[chave];
    if (acoes) {
      await tx.pdvPapelPermissao.upsert({
        where: { papelId_chave: { papelId: salvo.id, chave } },
        update: linhaDasAcoes(acoes), create: { papelId: salvo.id, chave, ...linhaDasAcoes(acoes) },
      });
    } else {
      await tx.pdvPapelPermissao.deleteMany({ where: { papelId: salvo.id, chave } });
    }
  }
  return salvo.id;
}

/** Grava o plano numa transação só. */
export async function aplicar(plano: Plano) {
  await prisma.$transaction(async (tx) => {
    const idDoPapel = new Map<string, string>();
    for (const papel of plano.papeis) idDoPapel.set(papel.nome, await gravarPapel(tx, papel));
    if (plano.pessoasNovas.length) {
      await tx.pdvPessoa.createMany({
        data: plano.pessoasNovas.map((p) => ({ id: p.id, nome: p.nome, ativo: true, usuarioErpId: p.id, origem: "MIGRACAO_A1" })),
        skipDuplicates: true,
      });
    }
    for (const { pessoaId, papel } of plano.papelDaPessoa) {
      await tx.pdvPessoa.update({ where: { id: pessoaId }, data: { papelId: idDoPapel.get(papel)! } });
    }
    for (const { pessoaId, chave, acoes } of plano.ajustesGravar) {
      await tx.pdvPessoaPermissao.upsert({
        where: { pessoaId_chave: { pessoaId, chave } }, update: linhaDasAcoes(acoes), create: { pessoaId, chave, ...linhaDasAcoes(acoes) },
      });
    }
    for (const { pessoaId, chave } of plano.ajustesTirar) {
      await tx.pdvPessoaPermissao.deleteMany({ where: { pessoaId, chave } });
    }
  }, { timeout: 60_000 });
}

export type Diferenca = { pessoaId: string; chave: ChavePdv; erp: Acoes; pdv: Acoes };

/** O efetivo do PDV de uma pessoa, lido das tabelas do PDV. */
export async function efetivoNoPdv(pessoaId: string): Promise<MapaDePermissoes> {
  const pessoa = await prisma.pdvPessoa.findUniqueOrThrow({
    where: { id: pessoaId }, select: { papel: { select: { tudo: true, ativo: true, permissoes: true } }, permissoes: true },
  });
  const papel = pessoa.papel?.ativo
    ? { tudo: pessoa.papel.tudo, permissoes: Object.fromEntries(pessoa.papel.permissoes.map((l) => [l.chave, acoesDaLinha(l)])) }
    : null;
  return permissoesEfetivas(papel, Object.fromEntries(pessoa.permissoes.map((l) => [l.chave, acoesDaLinha(l)])));
}

/** Pessoa por pessoa e chave por chave, o efetivo do ERP contra o do PDV. Tem que dar lista vazia. */
export async function conferir(recorte: Recorte = {}): Promise<Diferenca[]> {
  const diferencas: Diferenca[] = [];
  for (const pessoa of await pessoasComVinculo(recorte)) {
    const doErp = await ponte().permissoesDoErp(pessoa.usuarioErpId);
    if (!doErp) continue;
    const noPdv = await efetivoNoPdv(pessoa.id);
    for (const chave of CHAVES_PDV) {
      const erp = normalizar(doErp.permissoes[chave]);
      if (!mesmasAcoes(erp, noPdv[chave])) diferencas.push({ pessoaId: pessoa.id, chave, erp, pdv: noPdv[chave] });
    }
  }
  return diferencas;
}
