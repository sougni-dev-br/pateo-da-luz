// Trilha das ações de gestão do PDV (fase A1, docs/PDV_A1_SEPARACAO_PLANO.md §4.4, D-A1-7, D-A1-13 e R-A1-8). A ação
// grava na PdvAuditoria (na transação dela, quando houver). A cópia no AuditLog do ERP vem depois, com o MESMO id, para
// a tela de auditoria do ERP continuar mostrando o PDV. Se a cópia falhar, a ação não é desfeita: `copiadaParaErpEm`
// fica vazio e a próxima cópia tenta de novo. Sem ERP, não há cópia.
import type { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";

import { prisma } from "../../config/database.js";
import { ponte } from "./erp/ponte.js";
import type { Autor } from "./pdv.erros.js";

type Db = Prisma.TransactionClient | typeof prisma;

export type RegistroDaTrilha = {
  acao: string;
  entidade: string;
  entidadeId?: string | null;
  antes?: unknown;
  depois?: unknown;
};

/** Quantas linhas pendentes cada rodada de cópia leva, para uma fila grande não travar a requisição. */
const LOTE_DA_COPIA = 50;

const json = (valor: unknown) => (valor === undefined || valor === null ? undefined : (valor as Prisma.InputJsonValue));

/**
 * Há linha que pode estar sem cópia? Começa ligada: a primeira rodada depois da subida varre o que ficou de antes.
 * Só com ela ligada o middleware consulta o banco (a PdvAuditoria não tem índice para "sem cópia").
 */
let haPendente = true;
/** Uma rodada de cópia por vez; quem chega no meio pede outra volta. */
let rodando: Promise<void> | null = null;
let deNovo = false;

/** Grava a linha da PdvAuditoria e devolve o id. Dentro de uma transação, use o `tx` dela. */
export async function registrarNaTrilha(db: Db, autor: Autor, registro: RegistroDaTrilha) {
  haPendente = true;
  const linha = await db.pdvAuditoria.create({
    data: {
      pessoaId: autor.userId || null,
      // A conta do ERP pela qual a ação entrou (login do ERP). No aparelho não há.
      usuarioErpId: autor.contaLogadaId ?? null,
      acao: registro.acao, entidade: registro.entidade, entidadeId: registro.entidadeId ?? null,
      antes: json(registro.antes), depois: json(registro.depois),
      ip: autor.ipAddress ?? null, navegador: autor.userAgent ?? null, origem: "PDV",
    },
    select: { id: true },
  });
  return linha.id;
}

/** Fora de transação: grava e já copia no ERP. */
export async function auditar(autor: Autor, registro: RegistroDaTrilha) {
  await registrarNaTrilha(prisma, autor, registro);
  await copiarTrilhaParaErp();
}

type Pendente = Prisma.PdvAuditoriaGetPayload<object>;

/** O `newValue` da cópia: o `depois` com a pessoa do PDV (id quando difere da conta, e o nome) para a tela do ERP. */
function depoisComPessoa(linha: Pendente, pessoa: { nome: string; usuarioErpId: string | null } | undefined) {
  const extra = {
    ...(linha.pessoaId && pessoa?.usuarioErpId !== linha.pessoaId ? { pessoaDoPdv: linha.pessoaId } : {}),
    ...(pessoa ? { nomeDaPessoa: pessoa.nome } : {}),
  };
  if (!Object.keys(extra).length) return linha.depois;
  const valor = linha.depois;
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return { ...(valor as Record<string, unknown>), ...extra };
  return valor === null ? extra : { valor, ...extra };
}

async function copiar(linha: Pendente, pessoa: { nome: string; usuarioErpId: string | null } | undefined) {
  await ponte().auditarNoErp({
    id: linha.id, em: linha.em,
    // No AuditLog, userId é sempre a conta do ERP da pessoa (null para pessoa só do PDV): nunca o id da pessoa.
    userId: pessoa ? pessoa.usuarioErpId : linha.usuarioErpId,
    action: linha.acao, entity: linha.entidade, entityId: linha.entidadeId,
    previousValue: linha.antes, newValue: depoisComPessoa(linha, pessoa),
    ipAddress: linha.ip, userAgent: linha.navegador,
  });
  // Só de vazio para preenchido (a trigger recusa o resto): duas cópias ao mesmo tempo marcam uma vez.
  await prisma.pdvAuditoria.updateMany({ where: { id: linha.id, copiadaParaErpEm: null }, data: { copiadaParaErpEm: new Date() } });
}

/** Uma rodada: até um lote de linhas sem cópia, das mais antigas para as mais novas. */
async function rodada() {
  if (!ponte().temErp || !haPendente) return;
  // Desliga ANTES de ler: o que for gravado durante a rodada liga de novo e não se perde.
  haPendente = false;
  try {
    const pendentes = await prisma.pdvAuditoria.findMany({
      where: { origem: "PDV", copiadaParaErpEm: null }, orderBy: [{ em: "asc" }, { id: "asc" }], take: LOTE_DA_COPIA,
    });
    if (!pendentes.length) return;
    // Lote cheio: pode haver mais, e a próxima volta segue.
    if (pendentes.length === LOTE_DA_COPIA) { haPendente = true; deNovo = true; }
    const ids = [...new Set(pendentes.flatMap((l) => (l.pessoaId ? [l.pessoaId] : [])))];
    const pessoas = new Map(
      (await prisma.pdvPessoa.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true, usuarioErpId: true } })).map((p) => [p.id, p]),
    );
    for (const linha of pendentes) {
      try {
        await copiar(linha, linha.pessoaId ? pessoas.get(linha.pessoaId) : undefined);
      } catch (erro) {
        haPendente = true; // fica para a próxima ação, sem insistir agora
        console.error(`[pdv-trilha] cópia no AuditLog falhou (${linha.acao}, ${linha.id}):`, erro instanceof Error ? erro.message : erro);
      }
    }
  } catch (erro) {
    haPendente = true;
    console.error("[pdv-trilha] leitura das cópias pendentes falhou:", erro instanceof Error ? erro.message : erro);
  }
}

/**
 * Copia no AuditLog as linhas do PDV ainda sem cópia. Nunca lança: uma falha vai para o log do servidor com a ação e
 * o id, e a linha fica para a próxima rodada. Uma rodada por vez; quem chama durante uma rodada espera a volta seguinte,
 * que já vê a linha dele.
 */
export function copiarTrilhaParaErp(): Promise<void> {
  if (rodando) {
    deNovo = true;
    return rodando;
  }
  rodando = (async () => {
    do {
      deNovo = false;
      await rodada();
    } while (deNovo && haPendente);
  })().finally(() => { rodando = null; });
  return rodando;
}

/** Para os testes: espera a cópia em segundo plano terminar. */
export const aguardarCopiaDaTrilha = () => rodando ?? Promise.resolve();

/**
 * Middleware dos roteadores do PDV: quando a resposta de uma ação (não leitura) termina, a transação dela já foi
 * gravada, e a cópia das linhas pendentes segue em segundo plano. Leituras não gravam trilha.
 */
export function copiarTrilhaAoTerminar(request: Request, response: Response, next: NextFunction) {
  // "close" vem também quando o cliente desiste no meio; a transação, se gravou, já gravou.
  if (request.method !== "GET" && request.method !== "HEAD") response.on("close", () => { if (haPendente) void copiarTrilhaParaErp(); });
  next();
}
