import { describe, expect, test } from "vitest";

import { pendenciasFiscais, type CamposFiscais } from "../completude.js";

const base: CamposFiscais = { ncm: "21069090", cest: null, cfop: "5102", origem: 0, cstIcms: null, csosn: null, cClassTrib: null, cstIbsCbs: null };

describe("completude do cadastro fiscal", () => {
  test("sem cadastro, faltam os campos básicos e o regime", () => {
    expect(pendenciasFiscais(null, null)).toEqual(["NCM", "CFOP", "origem", "regime do emitente (configure o emitente)"]);
  });

  test("origem 0 conta como preenchida", () => {
    expect(pendenciasFiscais({ ...base, csosn: "102" }, "SIMPLES")).toEqual([]);
    expect(pendenciasFiscais({ ...base, csosn: "102" }, "MEI")).toEqual([]);
  });

  test("regime normal pede CST, cClassTrib e CST do IBS/CBS", () => {
    expect(pendenciasFiscais(base, "NORMAL")).toEqual(["CST do ICMS", "cClassTrib", "CST do IBS/CBS"]);
    expect(pendenciasFiscais({ ...base, cstIcms: "00", cClassTrib: "000001", cstIbsCbs: "000" }, "NORMAL")).toEqual([]);
  });

  test("substituição tributária pede CEST", () => {
    expect(pendenciasFiscais({ ...base, csosn: "500" }, "SIMPLES_EXCESSO")).toEqual(["CEST (obrigatório na substituição tributária)"]);
    expect(pendenciasFiscais({ ...base, csosn: "500", cest: "0300700" }, "SIMPLES")).toEqual([]);
    expect(pendenciasFiscais({ ...base, cstIcms: "60", cClassTrib: "000001", cstIbsCbs: "000" }, "NORMAL"))
      .toEqual(["CEST (obrigatório na substituição tributária)"]);
  });
});
