import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { CANAIS_DE_CONTATO } from "../customers/customers.schema.js";
import type { Autor } from "../customers/customers.service.js";
import { auditLog } from "../security/security-utils.js";
import { ErroDeReserva } from "./reservations.errors.js";
import { TURNOS } from "./reservations.rules.js";
import type { Configuracao } from "./reservations.config.schema.js";

const porOrdem = [{ sortOrder: "asc" as const }, { name: "asc" as const }];
const semChave = <T extends { nameKey: string }>({ nameKey: _chave, ...registro }: T) => registro;

/** Tipos, ambientes, origens, turnos e regras; `soAtivos` para montar o cadastro, tudo para a tela de configurações. */
export async function listarConfiguracao(soAtivos: boolean) {
  const where = soAtivos ? { isActive: true } : {};
  const [tipos, ambientes, origens, turnos, config] = await Promise.all([
    prisma.reservationType.findMany({ where, orderBy: porOrdem }),
    prisma.reservationArea.findMany({ where, orderBy: porOrdem }),
    prisma.customerSource.findMany({ where, orderBy: porOrdem }),
    prisma.reservationShiftSetting.findMany(),
    prisma.reservationSettings.findUnique({ where: { id: "singleton" } }),
  ]);
  const { id: _id, updatedAt: _quando, ...settings } = config ?? ({} as NonNullable<typeof config>);
  return {
    types: tipos.map(semChave),
    areas: ambientes.map(semChave),
    sources: origens.map(semChave),
    shifts: TURNOS.map((shift) => {
      const t = turnos.find((item) => item.shift === shift);
      return { shift, capacity: t?.capacity ?? null, startTime: t?.startTime ?? null, endTime: t?.endTime ?? null };
    }),
    channels: CANAIS_DE_CONTATO,
    settings,
  };
}

export async function salvarConfiguracao({ shifts, ...settings }: Configuracao, autor: Autor) {
  await prisma.$transaction(async (tx) => {
    await tx.reservationSettings.upsert({ where: { id: "singleton" }, update: settings, create: { id: "singleton", ...settings } });
    for (const { shift, ...dados } of shifts) {
      await tx.reservationShiftSetting.upsert({ where: { shift }, update: dados, create: { shift, ...dados } });
    }
    await auditLog({ ...autor, action: "UPDATE_RESERVATION_SETTINGS", entity: "ReservationSettings", entityId: "singleton", newValue: { ...settings, shifts } }, tx);
  });
  return listarConfiguracao(false);
}

export type Cadastro = "types" | "areas" | "sources";

const CADASTROS = {
  types: { tabela: "reservationType", entidade: "ReservationType", nome: "um tipo" },
  areas: { tabela: "reservationArea", entidade: "ReservationArea", nome: "um ambiente" },
  sources: { tabela: "customerSource", entidade: "CustomerSource", nome: "uma origem" },
} as const;

type Registro = { name: string } & Record<string, unknown>;
type Tabela = {
  create: (args: { data: Registro & { nameKey: string } }) => Promise<{ id: string; nameKey: string }>;
  update: (args: { where: { id: string }; data: Registro & { nameKey: string } }) => Promise<{ id: string; nameKey: string }>;
};

/** Cria (sem id) ou substitui (com id) um item de configuração. Nada é apagado: desativa-se. */
export async function salvarCadastro(cadastro: Cadastro, dados: Registro, autor: Autor, id?: string) {
  const { tabela, entidade, nome } = CADASTROS[cadastro];
  const data = { ...dados, nameKey: normalizeText(dados.name) };
  try {
    return await prisma.$transaction(async (tx) => {
      const alvo = tx[tabela] as unknown as Tabela;
      const gravado = id ? await alvo.update({ where: { id }, data }) : await alvo.create({ data });
      await auditLog({ ...autor, action: id ? "UPDATE_RESERVATION_CONFIG" : "CREATE_RESERVATION_CONFIG", entity: entidade, entityId: gravado.id, newValue: dados }, tx);
      return semChave(gravado);
    });
  } catch (erro) {
    if (!(erro instanceof Prisma.PrismaClientKnownRequestError)) throw erro;
    if (erro.code === "P2002") throw new ErroDeReserva(409, `Já existe ${nome} com este nome.`);
    if (erro.code === "P2025") throw new ErroDeReserva(404, "Registro não encontrado.");
    throw erro;
  }
}
