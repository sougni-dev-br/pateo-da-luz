import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { novoClienteSchema } from "../customers/customers.schema.js";
import { conferirOrigem, gravarClienteNovo, type Autor } from "../customers/customers.service.js";
import { auditLog } from "../security/security-utils.js";
import { colunasDoSinal, conferirSinalSoNaReserva, sinalDe } from "./reservations.deposit.js";
import { ANONIMIZADA, ErroDeReserva, MUDOU_NO_CAMINHO, NAO_ENCONTRADA } from "./reservations.errors.js";
import { fichaDaReserva } from "./reservations.queries.js";
import { codigoDaReserva, dataDoDia, diaDe, hojeEmSaoPaulo, REMARCAVEIS } from "./reservations.rules.js";
import type { EdicaoDeReserva, NovaReserva } from "./reservations.schema.js";

const SEM_VALORES = "Esta reserva tem evento: para mudar sinal ou cortesias é preciso a permissão de valores de eventos.";

const SINAL_OCULTO = "O sinal desta reserva com evento só pode ser alterado por quem vê os valores de eventos.";

export type NosValores = { ver: () => Promise<boolean>; editar: () => Promise<boolean> };

/**
 * Num evento, sinal e cortesias mudam o total e o saldo: pedem a mesma permissão das parcelas. Quem não
 * vê o sinal manda o campo vazio, e o gravado fica como está; mandar qualquer valor é recusado, mesmo
 * o igual, para a resposta não servir de adivinhação.
 */
async function conferirQuemMexeNoDinheiro(reservationId: string, mudados: string[], mandouSinal: boolean, valores: NosValores) {
  if (!(await prisma.reservationEvent.findUnique({ where: { reservationId }, select: { id: true } }))) return { sinalOculto: false };
  const sinalOculto = !(await valores.ver());
  if (sinalOculto && mandouSinal) throw new ErroDeReserva(403, SINAL_OCULTO);
  const mudou = mudados.filter((campo) => !(sinalOculto && campo === "deposit"));
  if (mudou.some((campo) => campo === "deposit" || campo === "courtesyPeople") && !(await valores.editar())) {
    throw new ErroDeReserva(403, SEM_VALORES);
  }
  return { sinalOculto };
}

/** Cliente, reserva e número saem juntos; duas tentativas resolvem a corrida pelo mesmo telefone ou toque duplo. */
const TENTATIVAS = 3;

const mesmoValor = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function conferirTipo(typeId: string, atual?: string) {
  if (typeId === atual) return null;
  const tipo = await prisma.reservationType.findUnique({ where: { id: typeId } });
  if (!tipo?.isActive) throw new ErroDeReserva(400, "Tipo de reserva inexistente ou desativado.");
  return tipo;
}

/** Trocar para um tipo comum deixaria o orçamento pendurado numa reserva que não é evento. */
async function conferirTrocaDeTipo(reservationId: string, typeId: string, atual: string) {
  const novo = await conferirTipo(typeId, atual);
  if (!novo || novo.isEvent) return;
  if (await prisma.reservationEvent.findUnique({ where: { reservationId }, select: { id: true } })) {
    throw new ErroDeReserva(409, "Esta reserva tem orçamento de evento: escolha um tipo marcado como evento.");
  }
}

async function conferirAmbiente(areaId: string | null, atual: string | null = null) {
  if (!areaId || areaId === atual) return;
  const ambiente = await prisma.reservationArea.findUnique({ where: { id: areaId } });
  if (!ambiente?.isActive) throw new ErroDeReserva(400, "Ambiente inexistente ou desativado.");
}

async function clienteDaReserva({ customerId, customer }: NovaReserva) {
  if (customerId) {
    const achado = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!achado) throw new ErroDeReserva(400, "Cliente não encontrado.");
    if (achado.anonymizedAt) throw new ErroDeReserva(409, CLIENTE_ANONIMIZADO);
    return { id: achado.id, novo: null };
  }
  const { phone, name, isWhatsapp, sourceId } = customer!;
  const achado = await prisma.customer.findUnique({ where: { phone } });
  if (achado) return { id: achado.id, novo: null };
  const novo = novoClienteSchema.safeParse({ name: name ?? "", phone, isWhatsapp, sourceId });
  if (!novo.success) throw new ErroDeReserva(400, "Telefone ainda não cadastrado: informe o nome do cliente.");
  await conferirOrigem(novo.data.sourceId);
  return { id: null, novo: novo.data };
}

/** Numeração por ano, numa só instrução: duas reservas ao mesmo tempo nunca recebem o mesmo número. */
async function proximoCodigo(tx: Prisma.TransactionClient) {
  const ano = Number(hojeEmSaoPaulo().slice(0, 4));
  const [linha] = await tx.$queryRaw<Array<{ currentValue: number }>>`
    INSERT INTO "ReservationSequence" ("year", "currentValue", "updatedAt")
    VALUES (${ano}, 1, CURRENT_TIMESTAMP)
    ON CONFLICT ("year") DO UPDATE
      SET "currentValue" = "ReservationSequence"."currentValue" + 1, "updatedAt" = CURRENT_TIMESTAMP
    RETURNING "currentValue"
  `;
  return codigoDaReserva(ano, Number(linha.currentValue));
}

const CLIENTE_ANONIMIZADO = "Este cliente foi anonimizado e não pode receber reservas.";

/**
 * Trava compartilhada na linha do cliente: uma anonimização simultânea espera a reserva entrar (e a
 * apaga junto), ou termina antes e a reserva não é criada.
 */
async function travarCliente(tx: Prisma.TransactionClient, id: string) {
  const linhas = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Customer" WHERE "id" = ${id} AND "anonymizedAt" IS NULL FOR SHARE`;
  if (linhas.length === 0) throw new ErroDeReserva(409, CLIENTE_ANONIMIZADO);
}

async function gravar(dados: NovaReserva, autor: Autor) {
  const { customerId: _id, customer: _cliente, date, deposit, ...campos } = dados;
  await conferirTipo(campos.typeId);
  await conferirAmbiente(campos.areaId);
  const sinal = await colunasDoSinal(deposit);
  const cliente = await clienteDaReserva(dados);

  return prisma.$transaction(async (tx) => {
    if (cliente.id) await travarCliente(tx, cliente.id);
    const customerId = cliente.id ?? (await gravarClienteNovo(tx, cliente.novo!, autor)).id;
    const criada = await tx.reservation.create({
      data: {
        ...campos,
        ...sinal,
        date: dataDoDia(date),
        code: await proximoCodigo(tx),
        customerId,
        status: "PRE_RESERVA",
        createdById: autor.userId,
        statusHistory: { create: { toStatus: "PRE_RESERVA", userId: autor.userId } },
      },
      select: { id: true },
    });
    await auditLog({ ...autor, action: "CREATE_RESERVATION", entity: "Reservation", entityId: criada.id, newValue: { date, shift: campos.shift } }, tx);
    return criada.id;
  });
}

/** Toque duplo ou reenvio devolve a reserva já criada; o mesmo identificador com outro conteúdo é erro. */
async function jaCriada(dados: NovaReserva, autor: Autor) {
  const anterior = await prisma.reservation.findUnique({
    where: { clientRequestId: dados.clientRequestId },
    include: { customer: { select: { phone: true } }, event: { select: { id: true } } },
  });
  if (!anterior) return null;
  // Tudo o que veio no formulário: devolver como salva uma alteração que não foi gravada a faria sumir.
  const { clientRequestId: _pedido, customerId, customer, date, ...campos } = dados;
  const gravados: Record<string, unknown> = { ...anterior, deposit: sinalDe(anterior) };
  // Com evento, não se compara: a resposta revelaria o sinal a quem não pode vê-lo.
  const mesmoPedido = !anterior.event
    && anterior.createdById === autor.userId
    && diaDe(anterior.date) === date
    && Object.entries(campos).every(([campo, valor]) => mesmoValor(gravados[campo], valor))
    && (customer ? anterior.customer.phone === customer.phone : anterior.customerId === customerId);
  if (!mesmoPedido) {
    throw new ErroDeReserva(409, `Este formulário já salvou a reserva ${anterior.code} com outros dados. Abra a reserva para alterar.`);
  }
  return anterior.id;
}

export async function criarReserva(dados: NovaReserva, autor: Autor): Promise<{ criada: boolean; ficha: Awaited<ReturnType<typeof fichaDaReserva>> }> {
  for (let tentativa = 1; ; tentativa += 1) {
    const repetida = dados.clientRequestId ? await jaCriada(dados, autor) : null;
    if (repetida) return { criada: false, ficha: await fichaDaReserva(repetida) };
    try {
      const id = await gravar(dados, autor);
      return { criada: true, ficha: await fichaDaReserva(id) };
    } catch (erro) {
      if (!(erro instanceof Prisma.PrismaClientKnownRequestError) || erro.code !== "P2002") throw erro;
      if (tentativa >= TENTATIVAS) throw new ErroDeReserva(409, "Não foi possível salvar agora. Tente novamente.");
    }
  }
}

export async function editarReserva(id: string, { updatedAt, keepDeposit, ...dados }: EdicaoDeReserva, autor: Autor, valores: NosValores) {
  const atual = await prisma.reservation.findUnique({ where: { id }, include: { customer: { select: { anonymizedAt: true } } } });
  if (!atual) throw new ErroDeReserva(404, NAO_ENCONTRADA);
  if (atual.customer.anonymizedAt) throw new ErroDeReserva(409, ANONIMIZADA);
  if (Date.parse(updatedAt) !== atual.updatedAt.getTime()) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
  const remarcou = dados.date !== diaDe(atual.date) || dados.shift !== atual.shift;
  if (remarcou && !REMARCAVEIS.includes(atual.status)) {
    throw new ErroDeReserva(409, "Data e turno só mudam enquanto a reserva está em pré-reserva ou confirmada.");
  }
  await conferirTrocaDeTipo(id, dados.typeId, atual.typeId);
  await conferirAmbiente(dados.areaId, atual.areaId);

  const gravados: Record<string, unknown> = { ...atual, date: diaDe(atual.date), deposit: sinalDe(atual) };
  const mudados = Object.entries(dados).filter(([campo, valor]) => !mesmoValor(valor, gravados[campo])).map(([campo]) => campo);
  const { deposit, ...resto } = dados;
  const aConferir = keepDeposit ? mudados.filter((campo) => campo !== "deposit") : mudados;
  const { sinalOculto } = await conferirQuemMexeNoDinheiro(id, aConferir, deposit !== null, valores);
  const manterSinal = sinalOculto || keepDeposit === true;
  const campos = manterSinal ? mudados.filter((campo) => campo !== "deposit") : mudados;
  const sinal = manterSinal ? {} : await colunasDoSinal(deposit, atual);

  await prisma.$transaction(async (tx) => {
    // A condição no próprio UPDATE barra o que cruzou no meio do caminho (outra edição, status, anonimização).
    const { count } = await tx.reservation.updateMany({
      where: { id, status: atual.status, updatedAt: atual.updatedAt, customer: { anonymizedAt: null } },
      data: { ...resto, ...sinal, date: dataDoDia(dados.date) },
    });
    if (count === 0) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
    if (deposit && !atual.depositAmount) await conferirSinalSoNaReserva(tx, id);
    const agendamento = remarcou
      ? { previousValue: { date: diaDe(atual.date), shift: atual.shift }, newValue: { campos, date: dados.date, shift: dados.shift } }
      : { newValue: { campos } };
    // LGPD: só os nomes dos campos; textos livres e contatos não entram na auditoria.
    await auditLog({ ...autor, action: "UPDATE_RESERVATION", entity: "Reservation", entityId: id, ...agendamento }, tx);
  });
  return fichaDaReserva(id);
}
