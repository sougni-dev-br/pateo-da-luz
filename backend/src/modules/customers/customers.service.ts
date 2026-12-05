import { Prisma, type Customer } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { auditLog } from "../security/security-utils.js";
import { normalizarTag, type Busca, type Consentimento, type EdicaoDeCliente, type NovoCliente } from "./customers.schema.js";

/** Quem fez a mudança, para a auditoria. */
export type Autor = { userId: string; ipAddress: string; userAgent: string };

export class ErroDeCliente extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string, readonly existing?: { id: string; name: string }) {
    super(message);
  }
}

const TELEFONE_EM_USO = "Já existe um cliente com este telefone.";
const ANONIMIZADO = "Este cliente foi anonimizado e não pode ser alterado.";
/** Menos dígitos que isto casaria com a base inteira. */
const MIN_DIGITOS_NA_BUSCA = 4;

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

export async function editarCliente(id: string, dados: EdicaoDeCliente, autor: Autor) {
  const atual = await clienteEditavel(id);
  await conferirOrigem(dados.sourceId, atual.sourceId);
  if (dados.phone !== atual.phone) await conferirTelefoneLivre(dados.phone, id);
  const campos = (Object.keys(dados) as Array<keyof EdicaoDeCliente>)
    .filter((campo) => JSON.stringify(dados[campo]) !== JSON.stringify(atual[campo]));

  return semTelefoneRepetido(() => prisma.$transaction(async (tx) => {
    // A condição no próprio UPDATE impede regravar dados em quem foi anonimizado no meio do caminho.
    const gravado = await tx.customer
      .update({ where: { id, anonymizedAt: null }, data: { ...dados, nameKey: normalizeText(dados.name) }, include: comOrigem })
      .catch((erro: unknown) => {
        if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2025") throw new ErroDeCliente(409, ANONIMIZADO);
        throw erro;
      });
    await auditLog({ ...autor, action: "UPDATE_CUSTOMER", entity: "Customer", entityId: id, newValue: { campos } }, tx);
    return paraTela(gravado);
  }));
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

function filtroPorTexto(q: string): Prisma.CustomerWhereInput[] {
  const filtros: Prisma.CustomerWhereInput[] = [];
  const nome = normalizeText(q);
  if (nome) filtros.push({ nameKey: { contains: nome } }, { companyName: { contains: q, mode: "insensitive" } });
  // O zero de discagem não existe no número gravado (E.164).
  const digitos = q.replace(/\D/g, "").replace(/^0+/, "");
  if (digitos.length >= MIN_DIGITOS_NA_BUSCA && /^[+\d\s().-]+$/.test(q)) {
    filtros.push({ phone: { contains: digitos } }, { secondaryPhone: { contains: digitos } });
  }
  return filtros;
}

/** Só o que a lista mostra: o restante da ficha sai um cliente por vez. */
const NA_LISTA = {
  id: true, name: true, phone: true, isWhatsapp: true, city: true, neighborhood: true, companyName: true,
  birthDay: true, birthMonth: true, tags: true, marketingConsent: true, ...comOrigem,
} satisfies Prisma.CustomerSelect;

export async function buscarClientes({ q, tag, sourceId, birthMonth, consent, page, pageSize }: Busca) {
  const porTexto = q ? filtroPorTexto(q) : [];
  const where: Prisma.CustomerWhereInput = {
    anonymizedAt: null,
    // Texto que não vira nenhum filtro (só pontuação) não pode devolver a base inteira.
    ...(q ? { OR: porTexto } : {}),
    ...(tag ? { tags: { has: normalizarTag(tag) } } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(birthMonth ? { birthMonth } : {}),
    ...(consent === undefined ? {} : { marketingConsent: consent }),
  };
  const [total, clientes] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({ where, select: NA_LISTA, orderBy: [{ nameKey: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return { total, page, pageSize, items: clientes };
}

export function origensAtivas() {
  return prisma.customerSource.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}
