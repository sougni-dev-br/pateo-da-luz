// Quando o cadastro fiscal de um produto está pronto para a nota. Depende do regime (CRT) do emitente:
// regime normal informa CST do ICMS e a classificação do IBS/CBS; Simples e MEI informam o CSOSN.
import type { FiscalCrt } from "@prisma/client";

export type CamposFiscais = {
  ncm: string | null; cest: string | null; cfop: string | null; origem: number | null;
  cstIcms: string | null; csosn: string | null; cClassTrib: string | null; cstIbsCbs: string | null;
};

/** CST e CSOSN que indicam substituição tributária: aí o CEST é obrigatório. */
const CST_COM_ST = new Set(["10", "30", "60", "70"]);
const CSOSN_COM_ST = new Set(["201", "202", "203", "500"]);

export function pendenciasFiscais(campos: CamposFiscais | null, crt: FiscalCrt | null): string[] {
  const c = campos ?? { ncm: null, cest: null, cfop: null, origem: null, cstIcms: null, csosn: null, cClassTrib: null, cstIbsCbs: null };
  const faltam: string[] = [];
  if (!c.ncm) faltam.push("NCM");
  if (!c.cfop) faltam.push("CFOP");
  if (c.origem === null || c.origem === undefined) faltam.push("origem");
  if (!crt) {
    faltam.push("regime do emitente (configure o emitente)");
    return faltam;
  }
  if (crt === "NORMAL") {
    if (!c.cstIcms) faltam.push("CST do ICMS");
    if (c.csosn) faltam.push("CSOSN não se usa no regime normal");
    if (!c.cClassTrib) faltam.push("cClassTrib");
    if (!c.cstIbsCbs) faltam.push("CST do IBS/CBS");
  } else {
    if (!c.csosn) faltam.push("CSOSN");
    if (c.cstIcms) faltam.push("CST do ICMS não se usa no Simples");
  }
  const comSt = (c.cstIcms && CST_COM_ST.has(c.cstIcms)) || (c.csosn && CSOSN_COM_ST.has(c.csosn));
  if (comSt && !c.cest) faltam.push("CEST (obrigatório na substituição tributária)");
  return faltam;
}
