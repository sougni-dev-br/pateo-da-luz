-- Itens vendidos em cada pedido de delivery da 99 (volume por prato).
ALTER TABLE "NoventaNoveSale" ADD COLUMN "itemsFetchedAt" TIMESTAMP(3);

CREATE TABLE "NoventaNoveSaleItem" (
    "id" TEXT NOT NULL,
    "deliveryStoreId" TEXT NOT NULL,
    "externalOrderId" TEXT NOT NULL,
    "itemSeq" INTEGER NOT NULL,
    "orderDate" TIMESTAMP(3) NOT NULL,
    "appItemId" TEXT,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "totalPriceCents" INTEGER NOT NULL,
    "subItems" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NoventaNoveSaleItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "nnsaleitem_store_order_seq_uniq" ON "NoventaNoveSaleItem"("deliveryStoreId", "externalOrderId", "itemSeq");
CREATE INDEX "nnsaleitem_orderdate_idx" ON "NoventaNoveSaleItem"("orderDate");
CREATE INDEX "nnsaleitem_store_item_idx" ON "NoventaNoveSaleItem"("deliveryStoreId", "appItemId");

ALTER TABLE "NoventaNoveSaleItem" ADD CONSTRAINT "NoventaNoveSaleItem_deliveryStoreId_fkey" FOREIGN KEY ("deliveryStoreId") REFERENCES "DeliveryStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
