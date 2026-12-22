import { prisma } from "../../config/database.js";
import { criarProtecao, ehPlataformaDeDelivery, type LinhaDeDelivery } from "./delivery-origins.js";
import { normalizePlatform, REVENUE_CHANNEL_DELIVERY } from "./revenue-channels.js";

type LinhaCrua = Omit<LinhaDeDelivery, "dia"> & { date: Date };

/** Recusa lançamento manual em dia e plataforma que já têm receita ativa fora de planilha. */
export async function assertDeliveryNaoCoberto(data: Date, sourcePlatform: string | null, ignorarId?: string) {
  if (!ehPlataformaDeDelivery(sourcePlatform)) return;
  const dia = data.toISOString().slice(0, 10);
  const inicio = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), 1));
  const fim = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + 1, 1));
  // O mês inteiro, não só o dia: o consolidado do iFood vale por todos os dias.
  const linhas = await prisma.$queryRaw<LinhaCrua[]>`
    SELECT "id", "date", "sourcePlatform", "importBatchId", "description"
    FROM "RevenueEntry"
    WHERE "status" <> 'CANCELLED'
      AND "channel" = ${REVENUE_CHANNEL_DELIVERY}
      AND "date" >= ${inicio}
      AND "date" < ${fim}
  `;
  const protegido = criarProtecao(
    linhas.filter((l) => l.id !== ignorarId).map((l) => ({ ...l, dia: l.date.toISOString().slice(0, 10) }))
  );
  if (protegido(dia, sourcePlatform)) {
    throw new Error(
      `${normalizePlatform(sourcePlatform)} ja tem receita ativa em ${dia} (integracao, portal ou lancamento manual). ` +
        "Edite ou cancele o lancamento existente para nao contar duas vezes."
    );
  }
}
