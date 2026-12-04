import { Prisma, type Customer } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { auditLog } from "../security/security-utils.js";
import { filtroDeClientes } from "./customers.filters.js";
import type { Busca, Consentimento, EdicaoDeCliente, NovoCliente } from "./customers.schema.js";

/** Quem fez a mudança, para a auditoria. */
export type Autor = { userId: string; ipAddress: string; userAgent: string };

export class ErroDeCliente extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string, readonly existing?: { id: string; name: string }) {
    super(message);
  }
}

const TELEFONE_EM_USO = "Já existe um cliente com este telefone.";
const ANONIMIZADO = "Este cliente foi anonimizado e não pode ser alterado.";
export const FICHA_MUDOU = "A ficha mudou enquanto você editava. Carregue a versão atual e refaça a alteração.";

const comOrigem = { source: { select: { id: true, name: true } } } as const;
type ClienteComOrigem = Customer & { source: { id: string; name: string } | null };

function paraTela({ nameKey: _nameKey, consentByUserId: _quem, sourceId: _origem, ...cliente }: ClienteComOrigem) {
  return cliente;
}

export async function conferirOrigem(sourceId: string | null, atual: string | null = null) {
  if (!sourceId || sourceId === atual) return;
  const origem = await prisma.customerSource.findUnique({ where: { id: sourceId } });
  if (!origem?.isActive) throw new ErroDeCliente(400, "Origem de captação inexistente ou desativada.");
}

async function conferirTelefoneLivre(phone: string, proprioId?: string) {
  const dono = await prisma.customer.findUnique({ where: { phone }, select: { id: true, name: true } });
  if (dono && dono.id !== proprioId) throw new ErroDeCliente(409, TELEFONE_EM_USO, dono);
}

/** Duas gravações do mesmo número ao mesmo tempo passam pela conferência; o índice único barra a segunda. */
async function semTelefoneRepetido<T>(gravar: () => Promise<T>): Promise<T> {
  try {
    return await gravar();
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") throw new ErroDeCliente(409, TELEFONE_EM_USO);
    throw erro;
  }
}

export async function conferirExistencia(id: string) {
  const cliente = await prisma.customer.findUnique({ where: { id }, select: { id: true } });
  if (!cliente) throw new ErroDeCliente(404, "Cliente não encontrado.");
}

async function clienteEditavel(id: string) {
  const cliente = await prisma.customer.findUnique({ where: { id } });
  if (!cliente) throw new ErroDeCliente(404, "Cliente não encontrado.");
  if (cliente.anonymizedAt) throw new ErroDeCliente(409, ANONIMIZADO);
  return cliente;
}

/** Cria o cliente (e a prova do consentimento) dentro de uma transação de quem chama. */
export async function gravarClienteNovo(tx: Prisma.TransactionClient, { marketingConsent, consentChannel, ...dados }: NovoCliente, autor: Autor) {
  const prova = marketingConsent && consentChannel ? { channel: consentChannel, userId: autor.userId } : null;
  const criado = await tx.customer.create({
    data: {
      ...dados,
      nameKey: normalizeText(dados.name),
      createdById: autor.userId,
      marketingConsent: prova !== null,
      consentAt: prova ? new Date() : null,
      consentChannel: prova?.channel ?? null,
      consentByUserId: prova?.userId ?? null,
    },
    include: comOrigem,
  });
  if (prova) await tx.customerConsentEvent.create({ data: { customerId: criado.id, granted: true, ...prova } });
  // LGPD: a auditoria registra o que aconteceu, nunca os dados de contato.
  await auditLog({ ...autor, action: "CREATE_CUSTOMER", entity: "Customer", entityId: criado.id, newValue: { consentimento: prova !== null } }, tx);
  return criado;
}

export async function criarCliente(dados: NovoCliente, autor: Autor) {
  await conferirOrigem(dados.sourceId);
  await conferirTelefoneLivre(dados.phone);
  return semTelefoneRepetido(() => prisma.$transaction(async (tx) => paraTela(await gravarClienteNovo(tx, dados, autor))));
}

/** O UPDATE condicional não achou a linha: ou anonimizaram, ou outra pessoa gravou antes. */
async function motivoDaRecusa(id: string): Promise<never> {
  await clienteEditavel(id);
  throw new ErroDeCliente(409, FICHA_MUDOU);
}

export async function editarCliente(id: string, { updatedAt, ...dados }: EdicaoDeCliente, autor: Autor) {
  const atual = await clienteEditavel(id);
  const versao = new Date(updatedAt);
  if (versao.getTime() !== atual.updatedAt.getTime()) throw new ErroDeCliente(409, FICHA_MUDOU);
  await conferirOrigem(dados.sourceId, atual.sourceId);
  if (dados.phone !== atual.phone) await conferirTelefoneLivre(dados.phone, id);
  const campos = (Object.keys(dados) as Array<keyof typeof dados>)
    .filter((campo) => JSON.stringify(dados[campo]) !== JSON.stringify(atual[campo]));

  return semTelefoneRepetido(() => prisma.$transaction(async (tx) => {
    // A condição no próprio UPDATE barra a anonimização e a edição que acontecem no meio do caminho.
    const gravado = await tx.customer.update({
      where: { id, anonymizedAt: null, updatedAt: versao }, data: { ...dados, nameKey: normalizeText(dados.name) }, include: comOrigem,
    });
    await auditLog({ ...autor, action: "UPDATE_CUSTOMER", entity: "Customer", entityId: id, newValue: { campos } }, tx);
    return paraTela(gravado);
  })).catch((erro: unknown) => {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2025") return motivoDaRecusa(id);
    throw erro;
  });
}

export async function registrarConsentimento(id: string, { granted, channel }: Consentimento, autor: Autor) {
  await clienteEditavel(id);
  await prisma.$transaction(async (tx) => {
    // A condição no próprio UPDATE evita duas provas quando o botão é tocado duas vezes.
    const { count } = await tx.customer.updateMany({
      where: { id, marketingConsent: !granted, anonymizedAt: null },
      data: { marketingConsent: granted, consentAt: new Date(), consentChannel: channel, consentByUserId: autor.userId },
    });
    if (count === 0) return;
    await tx.customerConsentEvent.create({ data: { customerId: id, granted, channel, userId: autor.userId } });
    await auditLog({ ...autor, action: granted ? "GRANT_MARKETING_CONSENT" : "REVOKE_MARKETING_CONSENT", entity: "Customer", entityId: id, newValue: { channel } }, tx);
  });
  return fichaDoCliente(id);
}

export async function fichaDoCliente(id: string) {
  const cliente = await prisma.customer.findUnique({
    where: { id },
    include: { ...comOrigem, consentLog: { orderBy: { createdAt: "desc" } } },
  });
  if (!cliente) throw new ErroDeCliente(404, "Cliente não encontrado.");
  const { consentLog, ...dados } = cliente;
  const usuarios = await prisma.user.findMany({
    where: { id: { in: [...new Set(consentLog.map((e) => e.userId))] } },
    select: { id: true, name: true },
  });
  const nomes = new Map(usuarios.map((u) => [u.id, u.name]));
  return {
    ...paraTela(dados),
    consentLog: consentLog.map((e) => ({ granted: e.granted, channel: e.channel, userName: nomes.get(e.userId) ?? null, createdAt: e.createdAt })),
  };
}

/** Só o que a lista mostra: o restante da ficha sai um cliente por vez. */
const NA_LISTA = {
  id: true, name: true, phone: true, isWhatsapp: true, city: true, neighborhood: true, companyName: true,
  birthDay: true, birthMonth: true, tags: true, marketingConsent: true, ...comOrigem,
} satisfies Prisma.CustomerSelect;

export async function buscarClientes({ consent, page, pageSize, ...filtro }: Busca) {
  const where: Prisma.CustomerWhereInput = { ...filtroDeClientes(filtro), ...(consent === undefined ? {} : { marketingConsent: consent }) };
  const [total, clientes] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({ where, select: NA_LISTA, orderBy: [{ nameKey: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return { total, page, pageSize, items: clientes };
}

export function origensAtivas() {
  return prisma.customerSource.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}
