-- Uma linha de Salão do PDV nativo por dia (A4 da sessão Agile × PDV nativo, 07/12/2026).
--
-- Num dia misto o Salão tem duas linhas, AGILE_PDV e PDV_NATIVO, e o total é a soma. A unicidade
-- da linha do Agile vive só no código (RevenueEntry_agile_lookup_idx não é único); a do PDV
-- nativo nasce garantida pelo banco, antes de existir qualquer gravador.
--
-- Pelo DIA, não pelo instante: hoje todo gravador ancora às 12:00 UTC, mas um gravador em
-- outro horário criaria uma segunda linha do mesmo dia que um índice em "date" não pegaria
-- (o defeito que dobrou abril e maio de 2026). "date" é timestamp sem fuso, gravado em UTC,
-- então "date"::date é o dia do calendário e a expressão é imutável.
--
-- Linha cancelada fica fora: cancelar e lançar de novo no mesmo dia continua possível.
-- Só cria índice: nada é apagado nem alterado. Em produção não há linha PDV_NATIVO (conferido
-- em 07/12/2026), então a criação não esbarra em duplicata.
CREATE UNIQUE INDEX IF NOT EXISTS "RevenueEntry_salao_pdv_nativo_dia_uniq"
  ON "RevenueEntry" (("date"::date), "channel")
  WHERE "sourcePlatform" = 'PDV_NATIVO' AND "status" <> 'CANCELLED';
