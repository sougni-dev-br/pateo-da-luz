// Prévia do faturamento do Shine PDV no ERP (fase 1 da integração). Só leitura.
// Permissão do módulo "faturamento-salao", a mesma da tela onde aparece; nunca por cargo.
import { Router } from "express";

import { requireMenuPermission } from "../../security/security-utils.js";
import { PeriodoDeConciliacaoInvalido, validarPeriodo } from "../agile/conciliacao-salao.service.js";
import { previaDoPdv } from "./previa.service.js";

export const pdvNativoIntegrationRouter = Router();

pdvNativoIntegrationRouter.get("/previa", async (request, response) => {
  const user = await requireMenuPermission(request, response);
  if (!user) return;
  let periodo: { inicio: string; fim: string };
  try {
    periodo = validarPeriodo(request.query.inicio, request.query.fim);
  } catch (error: unknown) {
    if (error instanceof PeriodoDeConciliacaoInvalido) {
      response.status(400).json({ message: error.message });
      return;
    }
    throw error;
  }
  try {
    response.json(await previaDoPdv(periodo.inicio, periodo.fim));
  } catch (error: unknown) {
    console.error("Falha na prévia do PDV no faturamento", error);
    response.status(500).json({ message: "Não foi possível montar a prévia do PDV agora." });
  }
});
