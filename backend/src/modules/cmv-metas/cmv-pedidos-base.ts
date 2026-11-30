import { Prisma } from "@prisma/client";

// Regras dos "pedidos em andamento" das Metas de CMV, num módulo só para serem usadas pelo painel,
// pelo aviso no pedido de compra e pelo cadastro das divisões sem importação circular.

// Pedido que já foi para revisão/aprovação/envio: dinheiro comprometido que ainda não virou nota em Compras.
// Rascunho não conta (ainda não é compromisso). Recebido em parte conta só o que falta receber.
export const STATUS_PEDIDO_COMPROMETIDO = ["EM_REVISAO", "APROVADO", "ENVIADO", "RECEBIDO_PARCIAL"];

/** Pedido parado há mais que isso provavelmente chegou sem vínculo com a nota ou foi esquecido: sai da conta. */
export const JANELA_PEDIDO_DIAS = 30;

/**
 * Valor que ainda falta chegar de um item de pedido (alias poi): o estimado vezes a fração não recebida.
 * O recebido vem das notas ligadas ao pedido; nota lançada sem vínculo não desconta aqui — por isso a janela.
 */
export const valorEmAbertoDoItem = Prisma.sql`COALESCE(poi."totalEstimated" * GREATEST(0, 1 - COALESCE(poi."receivedQuantity", 0) / NULLIF(COALESCE(poi."approvedQuantity", poi."requestedQuantity"), 0)), 0)`;

/** Pedido (alias po) com entrega prevista — ou, sem previsão, a última movimentação — a partir de "desde". */
export const pedidoNaJanela = (desde: Date) =>
  Prisma.sql`COALESCE(po."expectedDeliveryDate", po."sentAt", po."approvedAt", po."sentToReviewAt", po."createdAt") >= ${desde}`;

/** Início da janela de pedidos: hoje (São Paulo, aaaa-mm-dd) menos JANELA_PEDIDO_DIAS. */
export const inicioDaJanelaDePedidos = (hoje: string) => new Date(new Date(`${hoje}T00:00:00.000Z`).getTime() - JANELA_PEDIDO_DIAS * 86_400_000);
