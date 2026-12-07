-- PDV nativo, Fase 1 (núcleo): só cria objetos novos. Nenhuma tabela existente é alterada.
-- As únicas referências a tabelas existentes são FKs de leitura (Dish, Product, DishCategory), com RESTRICT.

-- CreateEnum
CREATE TYPE "TurnoCaixaStatus" AS ENUM ('ABERTO', 'FECHADO');

-- CreateEnum
CREATE TYPE "TurnoCaixaMovimentoTipo" AS ENUM ('SANGRIA', 'SUPRIMENTO');

-- CreateEnum
CREATE TYPE "PdvTerminalTipo" AS ENUM ('CAIXA', 'GARCOM');

-- CreateEnum
CREATE TYPE "PdvComandaStatus" AS ENUM ('ABERTA', 'CONTA_PEDIDA', 'FECHADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "PdvPedidoStatus" AS ENUM ('ABERTO', 'FECHADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "PdvPedidoOrigem" AS ENUM ('PDV_NATIVO');

-- CreateEnum
CREATE TYPE "PdvDocumentoTipo" AS ENUM ('NAO_FISCAL');

-- CreateEnum
CREATE TYPE "PdvDescontoTipo" AS ENUM ('PERCENTUAL', 'VALOR');

-- CreateEnum
CREATE TYPE "PdvConsumidorTipo" AS ENUM ('CPF', 'CNPJ');

-- CreateEnum
CREATE TYPE "PdvItemStatus" AS ENUM ('ATIVO', 'CANCELADO', 'PERDA');

-- CreateEnum
CREATE TYPE "PdvUnidade" AS ENUM ('UN', 'KG', 'PESSOA');

-- CreateEnum
CREATE TYPE "PdvProdutoTipo" AS ENUM ('UNITARIO', 'POR_PESSOA', 'FAIXA_HORARIO', 'PESO');

-- CreateEnum
CREATE TYPE "PdvFormaPagamento" AS ENUM ('DINHEIRO', 'CREDITO', 'DEBITO', 'VALE_ALIMENTACAO', 'VALE_REFEICAO', 'PIX_ESTATICO', 'OUTRO');

-- CreateEnum
CREATE TYPE "PdvPagamentoStatus" AS ENUM ('APROVADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "PdvAjusteTipo" AS ENUM ('DESCONTO', 'CANCELAMENTO_ITEM', 'CANCELAMENTO_PEDIDO', 'ESTORNO_PAGAMENTO', 'TRANSFERENCIA_ITEM', 'TRANSFERENCIA_MESA', 'JUNCAO', 'REMOCAO_TAXA_SERVICO', 'ACRESCIMO', 'SANGRIA', 'SUPRIMENTO', 'REABERTURA');

-- CreateTable
CREATE TABLE "TurnoCaixa" (
    "id" TEXT NOT NULL,
    "dataOperacional" DATE NOT NULL,
    "numero" INTEGER NOT NULL,
    "status" "TurnoCaixaStatus" NOT NULL DEFAULT 'ABERTO',
    "fundoTroco" DECIMAL(14,2) NOT NULL,
    "abertoPorId" TEXT NOT NULL,
    "abertoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechadoPorId" TEXT,
    "fechadoEm" TIMESTAMP(3),
    "observacao" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TurnoCaixa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TurnoCaixaMovimento" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "turnoId" TEXT NOT NULL,
    "tipo" "TurnoCaixaMovimentoTipo" NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "motivo" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TurnoCaixaMovimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TurnoCaixaContagem" (
    "id" TEXT NOT NULL,
    "turnoId" TEXT NOT NULL,
    "forma" "PdvFormaPagamento" NOT NULL,
    "esperado" DECIMAL(14,2) NOT NULL,
    "contado" DECIMAL(14,2) NOT NULL,
    "diferenca" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "TurnoCaixaContagem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvTerminal" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" "PdvTerminalTipo" NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvTerminal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvSessao" (
    "id" TEXT NOT NULL,
    "turnoId" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "operadorId" TEXT NOT NULL,
    "abertaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechadaEm" TIMESTAMP(3),

    CONSTRAINT "PdvSessao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvMesa" (
    "id" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "nome" TEXT,
    "capacidade" INTEGER,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvMesa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvComanda" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "mesaId" TEXT,
    "numero" INTEGER NOT NULL,
    "status" "PdvComandaStatus" NOT NULL DEFAULT 'ABERTA',
    "pessoas" INTEGER NOT NULL DEFAULT 1,
    "abertaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "abertaPorId" TEXT NOT NULL,
    "juntadaEmId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvComanda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvPedido" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "comandaId" TEXT NOT NULL,
    "sessaoId" TEXT NOT NULL,
    "turnoId" TEXT NOT NULL,
    "origem" "PdvPedidoOrigem" NOT NULL DEFAULT 'PDV_NATIVO',
    "status" "PdvPedidoStatus" NOT NULL DEFAULT 'ABERTO',
    "dataOperacional" DATE NOT NULL,
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxaServicoPercentual" DECIMAL(5,2) NOT NULL,
    "taxaServicoValor" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxaServicoRemovida" BOOLEAN NOT NULL DEFAULT false,
    "descontoTipo" "PdvDescontoTipo",
    "descontoInformado" DECIMAL(14,2),
    "descontoValor" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "acrescimoValor" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "trocoValor" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "consumidorDocumento" TEXT,
    "consumidorTipo" "PdvConsumidorTipo",
    "documentoTipo" "PdvDocumentoTipo" NOT NULL DEFAULT 'NAO_FISCAL',
    "fechadoEm" TIMESTAMP(3),
    "fechadoPorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvPedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvItemPedido" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "codigoVendido" TEXT NOT NULL,
    "descricaoVendida" TEXT NOT NULL,
    "unidade" "PdvUnidade" NOT NULL,
    "quantidade" DECIMAL(14,4) NOT NULL,
    "precoUnitario" DECIMAL(14,4) NOT NULL,
    "valorBruto" DECIMAL(14,2) NOT NULL,
    "descontoRateado" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "acrescimoRateado" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxaServicoRateada" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "observacao" TEXT,
    "status" "PdvItemStatus" NOT NULL DEFAULT 'ATIVO',
    "enviadoProducaoEm" TIMESTAMP(3),
    "lancadoPorId" TEXT NOT NULL,
    "lancadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdvItemPedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvItemModificador" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "precoAdicional" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PdvItemModificador_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvModificadorOpcao" (
    "id" TEXT NOT NULL,
    "produtoId" TEXT,
    "categoriaId" TEXT,
    "descricao" TEXT NOT NULL,
    "precoAdicional" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvModificadorOpcao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvPagamento" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "forma" "PdvFormaPagamento" NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "bandeira" TEXT,
    "autorizacao" TEXT,
    "nsu" TEXT,
    "cnpjCredenciadora" TEXT,
    "integrado" BOOLEAN NOT NULL DEFAULT false,
    "pagadorRotulo" TEXT,
    "status" "PdvPagamentoStatus" NOT NULL DEFAULT 'APROVADO',
    "lancadoPorId" TEXT NOT NULL,
    "lancadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdvPagamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvAjusteAuditoria" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tipo" "PdvAjusteTipo" NOT NULL,
    "pedidoId" TEXT,
    "itemId" TEXT,
    "turnoId" TEXT,
    "motivo" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "supervisorId" TEXT,
    "valorAntes" DECIMAL(14,2),
    "valorDepois" DECIMAL(14,2),
    "detalhe" JSONB,
    "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdvAjusteAuditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvSupervisorPin" (
    "userId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "tentativasFalhas" INTEGER NOT NULL DEFAULT 0,
    "bloqueadoAte" TIMESTAMP(3),
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvSupervisorPin_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PdvProduto" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "categoriaId" TEXT NOT NULL,
    "tipo" "PdvProdutoTipo" NOT NULL DEFAULT 'UNITARIO',
    "dishId" TEXT,
    "productId" TEXT,
    "precoBase" DECIMAL(14,4) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "atalho" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvProduto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvTabelaPreco" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "diasSemana" INTEGER[],
    "horaInicio" TEXT NOT NULL,
    "horaFim" TEXT NOT NULL,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvTabelaPreco_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvTabelaPrecoItem" (
    "id" TEXT NOT NULL,
    "tabelaId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "preco" DECIMAL(14,4) NOT NULL,

    CONSTRAINT "PdvTabelaPrecoItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvConfiguracao" (
    "id" TEXT NOT NULL DEFAULT 'unica',
    "taxaServicoPercentual" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "descontoMaximoSemSupervisor" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "vendaPorPesoAtiva" BOOLEAN NOT NULL DEFAULT false,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "atualizadoPorId" TEXT,

    CONSTRAINT "PdvConfiguracao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TurnoCaixa_dataOperacional_numero_key" ON "TurnoCaixa"("dataOperacional", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "TurnoCaixaMovimento_clientId_key" ON "TurnoCaixaMovimento"("clientId");

-- CreateIndex
CREATE INDEX "TurnoCaixaMovimento_turnoId_idx" ON "TurnoCaixaMovimento"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "TurnoCaixaContagem_turnoId_forma_key" ON "TurnoCaixaContagem"("turnoId", "forma");

-- CreateIndex
CREATE UNIQUE INDEX "PdvTerminal_nome_key" ON "PdvTerminal"("nome");

-- CreateIndex
CREATE INDEX "PdvSessao_turnoId_idx" ON "PdvSessao"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "PdvMesa_numero_key" ON "PdvMesa"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "PdvComanda_clientId_key" ON "PdvComanda"("clientId");

-- CreateIndex
CREATE INDEX "PdvComanda_mesaId_status_idx" ON "PdvComanda"("mesaId", "status");

-- CreateIndex
CREATE INDEX "PdvComanda_status_idx" ON "PdvComanda"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PdvPedido_clientId_key" ON "PdvPedido"("clientId");

-- CreateIndex
CREATE INDEX "PdvPedido_dataOperacional_idx" ON "PdvPedido"("dataOperacional");

-- CreateIndex
CREATE INDEX "PdvPedido_turnoId_idx" ON "PdvPedido"("turnoId");

-- CreateIndex
CREATE INDEX "PdvPedido_comandaId_idx" ON "PdvPedido"("comandaId");

-- CreateIndex
CREATE UNIQUE INDEX "PdvItemPedido_clientId_key" ON "PdvItemPedido"("clientId");

-- CreateIndex
CREATE INDEX "PdvItemPedido_pedidoId_idx" ON "PdvItemPedido"("pedidoId");

-- CreateIndex
CREATE INDEX "PdvItemModificador_itemId_idx" ON "PdvItemModificador"("itemId");

-- CreateIndex
CREATE INDEX "PdvModificadorOpcao_produtoId_idx" ON "PdvModificadorOpcao"("produtoId");

-- CreateIndex
CREATE INDEX "PdvModificadorOpcao_categoriaId_idx" ON "PdvModificadorOpcao"("categoriaId");

-- CreateIndex
CREATE UNIQUE INDEX "PdvPagamento_clientId_key" ON "PdvPagamento"("clientId");

-- CreateIndex
CREATE INDEX "PdvPagamento_pedidoId_idx" ON "PdvPagamento"("pedidoId");

-- CreateIndex
CREATE UNIQUE INDEX "PdvAjusteAuditoria_clientId_key" ON "PdvAjusteAuditoria"("clientId");

-- CreateIndex
CREATE INDEX "PdvAjusteAuditoria_pedidoId_idx" ON "PdvAjusteAuditoria"("pedidoId");

-- CreateIndex
CREATE INDEX "PdvAjusteAuditoria_em_idx" ON "PdvAjusteAuditoria"("em");

-- CreateIndex
CREATE INDEX "PdvAjusteAuditoria_turnoId_idx" ON "PdvAjusteAuditoria"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "PdvProduto_codigo_key" ON "PdvProduto"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "PdvProduto_atalho_key" ON "PdvProduto"("atalho");

-- CreateIndex
CREATE INDEX "PdvProduto_categoriaId_idx" ON "PdvProduto"("categoriaId");

-- CreateIndex
CREATE INDEX "PdvProduto_ativo_idx" ON "PdvProduto"("ativo");

-- CreateIndex
CREATE UNIQUE INDEX "PdvTabelaPrecoItem_tabelaId_produtoId_key" ON "PdvTabelaPrecoItem"("tabelaId", "produtoId");

-- AddForeignKey
ALTER TABLE "TurnoCaixaMovimento" ADD CONSTRAINT "TurnoCaixaMovimento_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaixaContagem" ADD CONSTRAINT "TurnoCaixaContagem_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvSessao" ADD CONSTRAINT "PdvSessao_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvSessao" ADD CONSTRAINT "PdvSessao_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PdvTerminal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvComanda" ADD CONSTRAINT "PdvComanda_mesaId_fkey" FOREIGN KEY ("mesaId") REFERENCES "PdvMesa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvComanda" ADD CONSTRAINT "PdvComanda_juntadaEmId_fkey" FOREIGN KEY ("juntadaEmId") REFERENCES "PdvComanda"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvPedido" ADD CONSTRAINT "PdvPedido_comandaId_fkey" FOREIGN KEY ("comandaId") REFERENCES "PdvComanda"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvPedido" ADD CONSTRAINT "PdvPedido_sessaoId_fkey" FOREIGN KEY ("sessaoId") REFERENCES "PdvSessao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvPedido" ADD CONSTRAINT "PdvPedido_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvItemPedido" ADD CONSTRAINT "PdvItemPedido_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvItemPedido" ADD CONSTRAINT "PdvItemPedido_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "PdvProduto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvItemModificador" ADD CONSTRAINT "PdvItemModificador_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PdvItemPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvModificadorOpcao" ADD CONSTRAINT "PdvModificadorOpcao_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "PdvProduto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvAjusteAuditoria" ADD CONSTRAINT "PdvAjusteAuditoria_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvAjusteAuditoria" ADD CONSTRAINT "PdvAjusteAuditoria_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PdvItemPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "DishCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvTabelaPrecoItem" ADD CONSTRAINT "PdvTabelaPrecoItem_tabelaId_fkey" FOREIGN KEY ("tabelaId") REFERENCES "PdvTabelaPreco"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdvTabelaPrecoItem" ADD CONSTRAINT "PdvTabelaPrecoItem_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "PdvProduto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Regras que o Prisma não expressa ------------------------------------------------------------

-- No máximo um turno ABERTO por vez.
CREATE UNIQUE INDEX "TurnoCaixa_um_aberto_key" ON "TurnoCaixa" ((true)) WHERE "status" = 'ABERTO';
-- Uma sessão aberta por terminal.
CREATE UNIQUE INDEX "PdvSessao_terminal_aberta_key" ON "PdvSessao" ("terminalId") WHERE "fechadaEm" IS NULL;
-- Um pedido aberto por comanda.
CREATE UNIQUE INDEX "PdvPedido_comanda_aberto_key" ON "PdvPedido" ("comandaId") WHERE "status" = 'ABERTO';

ALTER TABLE "TurnoCaixa" ADD CONSTRAINT "TurnoCaixa_numero_check" CHECK ("numero" IN (1, 2));
ALTER TABLE "TurnoCaixa" ADD CONSTRAINT "TurnoCaixa_fundoTroco_check" CHECK ("fundoTroco" >= 0);
ALTER TABLE "TurnoCaixaMovimento" ADD CONSTRAINT "TurnoCaixaMovimento_valor_check" CHECK ("valor" > 0);
ALTER TABLE "TurnoCaixaContagem" ADD CONSTRAINT "TurnoCaixaContagem_valores_check" CHECK ("esperado" >= 0 AND "contado" >= 0);
ALTER TABLE "PdvComanda" ADD CONSTRAINT "PdvComanda_pessoas_check" CHECK ("pessoas" >= 1);
ALTER TABLE "PdvPedido" ADD CONSTRAINT "PdvPedido_valores_check" CHECK (
  "subtotal" >= 0 AND "taxaServicoPercentual" >= 0 AND "taxaServicoValor" >= 0 AND "descontoValor" >= 0
  AND "acrescimoValor" >= 0 AND "total" >= 0 AND "trocoValor" >= 0);
ALTER TABLE "PdvPedido" ADD CONSTRAINT "PdvPedido_consumidor_check" CHECK (
  ("consumidorDocumento" IS NULL AND "consumidorTipo" IS NULL)
  OR ("consumidorTipo" = 'CPF' AND "consumidorDocumento" ~ '^[0-9]{11}$')
  OR ("consumidorTipo" = 'CNPJ' AND "consumidorDocumento" ~ '^[0-9]{14}$'));
ALTER TABLE "PdvItemPedido" ADD CONSTRAINT "PdvItemPedido_valores_check" CHECK (
  "quantidade" > 0 AND "precoUnitario" >= 0 AND "valorBruto" >= 0
  AND "descontoRateado" >= 0 AND "acrescimoRateado" >= 0 AND "taxaServicoRateada" >= 0);
ALTER TABLE "PdvItemModificador" ADD CONSTRAINT "PdvItemModificador_preco_check" CHECK ("precoAdicional" >= 0);
ALTER TABLE "PdvModificadorOpcao" ADD CONSTRAINT "PdvModificadorOpcao_preco_check" CHECK ("precoAdicional" >= 0);
ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_valor_check" CHECK ("valor" > 0);
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_preco_check" CHECK ("precoBase" >= 0);
-- Produto do PDV aponta para a ficha OU para o insumo de revenda, nunca os dois.
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_origem_check" CHECK (NOT ("dishId" IS NOT NULL AND "productId" IS NOT NULL));
ALTER TABLE "PdvTabelaPreco" ADD CONSTRAINT "PdvTabelaPreco_horas_check" CHECK (
  "horaInicio" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "horaFim" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "PdvTabelaPrecoItem" ADD CONSTRAINT "PdvTabelaPrecoItem_preco_check" CHECK ("preco" >= 0);
ALTER TABLE "PdvConfiguracao" ADD CONSTRAINT "PdvConfiguracao_unica_check" CHECK ("id" = 'unica');
ALTER TABLE "PdvConfiguracao" ADD CONSTRAINT "PdvConfiguracao_valores_check" CHECK (
  "taxaServicoPercentual" >= 0 AND "taxaServicoPercentual" <= 100 AND "descontoMaximoSemSupervisor" >= 0);

-- Seeds idempotentes ---------------------------------------------------------------------------

-- Configuração: taxa de 10%, todo desconto pede supervisor, venda por peso desligada.
INSERT INTO "PdvConfiguracao" ("id", "taxaServicoPercentual", "descontoMaximoSemSupervisor", "vendaPorPesoAtiva", "atualizadoEm")
VALUES ('unica', 10, 0, false, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Permissões. Garçom e operador de caixa recebem acesso por usuário na tela de Permissões.
-- ESTOQUISTA não recebe o PDV.
INSERT INTO "RoleMenuPermission"
  ("id", "role", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'ADMIN',           'pdv',            'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'pdv',            'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO',    'pdv',            'VIEW', true,  false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN',           'pdv-turno',      'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'pdv-turno',      'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO',    'pdv-turno',      'VIEW', true,  false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN',           'pdv-supervisao', 'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'pdv-supervisao', 'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN',           'pdv-cadastros',  'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'pdv-cadastros',  'FULL', true,  true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO',    'pdv-cadastros',  'VIEW', true,  false, false, false, false, false, CURRENT_TIMESTAMP)
ON CONFLICT ("role", "menuId") DO NOTHING;
