// Quem "manda" num dia de delivery. A planilha grava "99Food"/"iFood" e as integrações gravam
// "NOVENTA_NOVE"/"IFOOD"; comparando o rótulo cru, o mesmo dia entrava duas vezes (99Food em
// abr/mai de 2026, R$ 143,7 mil a mais). Regra: o que NÃO nasceu de planilha (sem importBatchId:
// integração, importação do portal ou lançamento manual) não é duplicado nem sobrescrito.

import { normalizePlatform } from "./revenue-channels.js";

const PLATAFORMAS_DE_DELIVERY = new Set(["99Food", "iFood", "Keeta"]);

export type LinhaDeDelivery = {
  id: string;
  /** Dia de calendário, YYYY-MM-DD. */
  dia: string;
  sourcePlatform: string | null;
  importBatchId: string | null;
  description: string | null;
};

export function ehPlataformaDeDelivery(sourcePlatform: string | null | undefined): boolean {
  return PLATAFORMAS_DE_DELIVERY.has(normalizePlatform(sourcePlatform));
}

/** O iFood do portal entra como uma linha por loja que vale pelo mês inteiro. */
export function ehConsolidadoDoMes(linha: { id: string; description: string | null }): boolean {
  return linha.id.startsWith("ifood-import-") || /consolidado do m[eê]s/i.test(linha.description ?? "");
}

export function criarProtecao(linhas: LinhaDeDelivery[]) {
  const dias = new Set<string>();
  const meses = new Set<string>();
  for (const linha of linhas) {
    if (linha.importBatchId || !ehPlataformaDeDelivery(linha.sourcePlatform)) continue;
    const plataforma = normalizePlatform(linha.sourcePlatform);
    if (ehConsolidadoDoMes(linha)) meses.add(`${linha.dia.slice(0, 7)}|${plataforma}`);
    else dias.add(`${linha.dia}|${plataforma}`);
  }
  return (dia: string, plataforma: string | null): boolean => {
    const canonica = normalizePlatform(plataforma);
    return dias.has(`${dia}|${canonica}`) || meses.has(`${dia.slice(0, 7)}|${canonica}`);
  };
}
