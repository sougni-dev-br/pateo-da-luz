-- Cancelamento por substituição (evento 110112): a nota original que a SEFAZ autorizou sem a resposta chegar fica no
-- estado SUBSTITUIDA e também recebe o cancelamento. O gatilho passa a aceitar essa nota (autorizada, com protocolo).
-- Continua valendo o resto: o cancelamento gravado não se desfaz e nota não autorizada não é cancelada.
CREATE OR REPLACE FUNCTION "nota_fiscal_cancelamento_fixo"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."estado" = 'CANCELADA' AND OLD."canceladaEm" IS NOT NULL AND (
       NEW."estado" IS DISTINCT FROM OLD."estado" OR NEW."canceladaEm" IS DISTINCT FROM OLD."canceladaEm"
       OR NEW."protocoloCancelamento" IS DISTINCT FROM OLD."protocoloCancelamento"
       OR NEW."xmlCancelamentoGz" IS DISTINCT FROM OLD."xmlCancelamentoGz") THEN
    RAISE EXCEPTION 'NFC-e: o cancelamento registrado não se desfaz.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."canceladaEm" IS NOT NULL AND OLD."canceladaEm" IS NULL
     AND NOT (OLD."estado" = 'AUTORIZADA' OR (OLD."estado" = 'SUBSTITUIDA' AND OLD."autorizadaEm" IS NOT NULL AND OLD."protocolo" IS NOT NULL)) THEN
    RAISE EXCEPTION 'NFC-e: só a nota autorizada pode ser cancelada.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
