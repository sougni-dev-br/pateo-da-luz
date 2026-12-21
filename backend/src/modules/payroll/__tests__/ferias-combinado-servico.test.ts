import { beforeEach, describe, expect, test, vi } from "vitest";

// Complemento do combinado no título FERIAS (aberto): valores fictícios — combinado 6.000, recibo líquido 6.000,
// gorjeta integral 1.500 por mês → remuneração (6.000 + 1.500) × 4/3 = 10.000; complemento 4.000.
vi.mock("../../../config/database.js", () => ({ prisma: { payrollItem: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() }, gorjetaIntegralInformada: { findMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() } } }));
vi.mock("../salario-combinado.service.js", () => ({ mapaCombinados: vi.fn(), gorjetasDaCompetencia: vi.fn() }));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn(async () => undefined) }));
vi.mock("../../security/security-utils.js", () => ({ auditLog: vi.fn(async () => undefined) }));

import { prisma } from "../../../config/database.js";
import { assertPeriodWritableForDate } from "../../cmv-real/cmv-real.service.js";
import { auditLog } from "../../security/security-utils.js";
import { gorjetasDaCompetencia, mapaCombinados } from "../salario-combinado.service.js";
import { RecusaFerias, somarCombinadoAFerias } from "../ferias-combinado.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const usuario = { id: "u1", name: "Eli" };
const baseDetails = () => ({ recibo: { hash: "h", liquido: 6000, proventos: 6000, descontos: 0 }, feriasProgramacaoId: null });
const titulo = (over: Record<string, unknown> = {}) => ({
  id: "f1", employeeId: "e1", amount: 6000, status: "PENDING", paymentDate: null,
  periodStart: new Date("2028-01-10T00:00:00Z"), details: baseDetails(),
  employee: { firstName: "Teodoro", lastName: "Fictício" }, ...over,
});
const apuracaoDe = (liquida: number) => new Map([["e1", { noPeriodo: true, gorjetaLiquida: liquida, pagoNaRescisao: false }]]);
const somado = (amount: number, complemento: number) => titulo({
  amount,
  details: { ...baseDetails(), origemValor: "FERIAS_COMBINADO", liquidoExtrato: 6000, complemento, complementoDescricao: "x", composicao: "y", feriasCombinado: { meses: [] } },
});

beforeEach(() => {
  vi.clearAllMocks();
  db.payrollItem.findFirst.mockResolvedValue(titulo());
  db.payrollItem.updateMany.mockResolvedValue({ count: 1 });
  db.gorjetaIntegralInformada.findMany.mockResolvedValue([]);
  db.gorjetaIntegralInformada.upsert.mockResolvedValue({});
  db.gorjetaIntegralInformada.deleteMany.mockResolvedValue({ count: 0 });
  vi.mocked(mapaCombinados).mockResolvedValue(new Map([["e1", 6000]]));
  vi.mocked(gorjetasDaCompetencia).mockResolvedValue(apuracaoDe(1500));
});

// Regra de 21/12/2026: o funcionário recebe (combinado + média) × 4/3 MENOS o INSS/IR do recibo; o complemento é inteiro dele.
describe("somarCombinadoAFerias desconta o INSS/IR do recibo", () => {
  // recibo: proventos 6.000, descontos 900 (INSS/IR), líquido 5.100. Devido 10.000 − 900 = 9.100 → complemento 4.000.
  const reciboComImposto = (over: Record<string, unknown> = {}) =>
    titulo({ amount: 5100, details: { recibo: { hash: "h", liquido: 5100, proventos: 6000, descontos: 900 }, feriasProgramacaoId: null }, ...over });

  test("título = remuneração − descontos do recibo; complemento = título − líquido (nenhum imposto no complemento)", async () => {
    db.payrollItem.findFirst.mockResolvedValue(reciboComImposto());
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa).toMatchObject({ remuneracao: 10000, descontosRecibo: 900, complemento: 4000, valorAntes: 5100, valorDepois: 9100 });
    expect(r.previa.formula).toContain("INSS/IR");
  });

  test("grava a soma com os descontos guardados nos detalhes", async () => {
    db.payrollItem.findFirst.mockResolvedValue(reciboComImposto());
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    const upd = db.payrollItem.updateMany.mock.calls[0][0];
    expect(upd.data.amount).toBe(9100);
    expect(upd.data.details.feriasCombinado).toMatchObject({ remuneracao: 10000, descontosRecibo: 900 });
  });

  test("título já somado com a regra antiga (imposto devolvido): refazer baixa para remuneração − descontos", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({
      amount: 10000,
      details: { recibo: { hash: "h", liquido: 5100, proventos: 6000, descontos: 900 }, origemValor: "FERIAS_COMBINADO", liquidoExtrato: 5100, complemento: 4900, complementoDescricao: "x", composicao: "y", feriasCombinado: { meses: [] } },
    }));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(r.previa).toMatchObject({ valorAntes: 10000, valorDepois: 9100 });
    expect(db.payrollItem.updateMany.mock.calls[0][0].data.amount).toBe(9100);
  });

  test("recibo sem os descontos: recusa (não dá para saber o que o funcionário recebe)", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({ details: { recibo: { hash: "h", liquido: 6000 } } }));
    await expect(somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario })).rejects.toMatchObject({ status: 422 });
  });

  test("desfazer a soma antiga não exige os descontos do recibo (sem combinado vigente)", async () => {
    vi.mocked(mapaCombinados).mockResolvedValue(new Map());
    db.payrollItem.findFirst.mockResolvedValue(titulo({
      amount: 10000,
      details: { recibo: { hash: "h", liquido: 6000 }, origemValor: "FERIAS_COMBINADO", liquidoExtrato: 6000, complemento: 4000, complementoDescricao: "x", composicao: "y", feriasCombinado: { meses: [] } },
    }));
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(db.payrollItem.updateMany.mock.calls[0][0].data.amount).toBe(6000);
  });

  test("sem proventos mas com líquido e descontos... e sem descontos mas com proventos: usa proventos − líquido", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({ amount: 5100, details: { recibo: { hash: "h", liquido: 5100, proventos: 6000 } } }));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.descontosRecibo).toBe(900);
  });
});

describe("somarCombinadoAFerias", () => {
  test("prévia (aplicar=false): calcula e não grava nada", async () => {
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.aplicado).toBe(false);
    expect(r.previa).toMatchObject({ combinado: 6000, mediaGorjeta: 1500, mesesContados: 12, remuneracao: 10000, complemento: 4000, valorAntes: 6000, valorDepois: 10000 });
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("a janela são as 12 competências anteriores ao mês do início do gozo (jan/2028 → jan–dez/2027)", async () => {
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    const meses = vi.mocked(gorjetasDaCompetencia).mock.calls.map((c) => `${c[0]}-${c[1]}`);
    expect(meses[0]).toBe("2027-1");
    expect(meses[11]).toBe("2027-12");
    expect(meses).toHaveLength(12);
    expect(mapaCombinados).toHaveBeenCalledWith(2028, 1, ["e1"]);
  });

  test("aplicar: soma ao título EM ABERTO, guarda composição, fórmula e fontes, e audita", async () => {
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(r.aplicado).toBe(true);
    const upd = db.payrollItem.updateMany.mock.calls[0][0];
    expect(upd.where).toMatchObject({ id: "f1", deletedAt: null, paymentDate: null });
    expect(upd.data.amount).toBe(10000);
    expect(upd.data.details).toMatchObject({
      recibo: { hash: "h", liquido: 6000, proventos: 6000, descontos: 0 }, origemValor: "FERIAS_COMBINADO", liquidoExtrato: 6000, complemento: 4000,
      feriasCombinado: { combinado: 6000, mediaGorjeta: 1500, remuneracao: 10000 },
    });
    expect(upd.data.details.feriasCombinado.meses).toHaveLength(12);
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "FERIAS_COMBINADO_SOMADO", entityId: "f1" }));
    expect(assertPeriodWritableForDate).toHaveBeenCalled();
  });

  test("nunca cria segundo título: só atualiza o existente (sem create)", async () => {
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(db.payrollItem.create).not.toHaveBeenCalled();
  });

  test("título pago: recusa e não altera", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({ paymentDate: new Date("2027-01-05T00:00:00Z"), status: "PAID" }));
    await expect(somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario })).rejects.toMatchObject({ status: 409 });
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
  });

  test("a gravação é condicionada a continuar em aberto (alguém pagou no meio: não grava)", async () => {
    db.payrollItem.updateMany.mockResolvedValue({ count: 0 });
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(r.aplicado).toBe(false);
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("recalcular: já somado → recalcula a partir do líquido do recibo, não soma em cima da soma", async () => {
    db.payrollItem.findFirst.mockResolvedValue(somado(10000, 4000));
    vi.mocked(mapaCombinados).mockResolvedValue(new Map([["e1", 6600]])); // reajuste do combinado antes do pagamento
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    // (6.600 + 1.500) × 4/3 = 10.800 → complemento 4.800; valor = 6.000 + 4.800
    expect(db.payrollItem.updateMany.mock.calls[0][0].data.amount).toBe(10800);
    expect(r.previa.valorAntes).toBe(10000);
  });

  test("valor do título mexido à mão (≠ esperado): recusa para não sobrescrever", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({ amount: 7777 }));
    await expect(somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario })).rejects.toMatchObject({ status: 409 });
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
  });

  test("sem combinado: recusa; se já estava somado, desfaz e volta ao líquido do recibo", async () => {
    vi.mocked(mapaCombinados).mockResolvedValue(new Map());
    await expect(somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario })).rejects.toBeInstanceOf(RecusaFerias);
    db.payrollItem.findFirst.mockResolvedValue(somado(10000, 4000));
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    const upd = db.payrollItem.updateMany.mock.calls[0][0];
    expect(upd.data.amount).toBe(6000);
    expect(upd.data.details).toEqual(baseDetails());
  });

  test("título que não veio de recibo (sem líquido do recibo): recusa", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({ details: {} }));
    await expect(somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario })).rejects.toMatchObject({ status: 422 });
  });

  test("título inexistente: 404", async () => {
    db.payrollItem.findFirst.mockResolvedValue(null);
    await expect(somarCombinadoAFerias({ payrollItemId: "x", aplicar: false, usuario })).rejects.toMatchObject({ status: 404 });
  });

  test("meses sem apuração: valores informados à mão preenchem e ficam marcados; o resto vira aviso", async () => {
    vi.mocked(gorjetasDaCompetencia).mockResolvedValue(null);
    const informadas = { "2027-01": 1000, "2027-02": 2000 };
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario, informadas });
    expect(r.previa.mesesContados).toBe(2);
    expect(r.previa.mediaGorjeta).toBe(1500);
    expect(r.previa.mesesAusentes).toHaveLength(10);
    expect(r.previa.avisos.join(" ")).toContain("10 mês");
    expect(r.previa.meses.filter((m) => m.origem === "INFORMADA")).toHaveLength(2);
  });

  test("informado 0 digitado sobre mês com apuração vale (zero explícito)", async () => {
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario, informadas: { "2027-03": 0 } });
    expect(r.previa.meses.find((m) => m.chave === "2027-03")).toMatchObject({ valor: 0, origem: "INFORMADA", apuracaoErp: 1500 });
    expect(r.previa.mediaGorjeta).toBe(1375); // 11 × 1.500 ÷ 12
  });

  test("apuração indisponível (erro): o valor informado à mão preenche o mês", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(gorjetasDaCompetencia).mockRejectedValue(new Error("falha"));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario, informadas: { "2027-03": 900 } });
    expect(r.previa.meses.find((m) => m.chave === "2027-03")).toMatchObject({ valor: 900, origem: "INFORMADA" });
    expect(r.previa.mediaGorjeta).toBe(900);
  });

  test("valores informados guardados na soma anterior são reaproveitados ao recalcular", async () => {
    vi.mocked(gorjetasDaCompetencia).mockResolvedValue(null);
    db.payrollItem.findFirst.mockResolvedValue(titulo({
      details: { ...baseDetails(), feriasCombinado: { meses: [{ chave: "2027-05", valor: 3000, origem: "INFORMADA" }] } },
    }));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.mesesContados).toBe(1);
    expect(r.previa.mediaGorjeta).toBe(3000);
  });

  test("valor informado inválido (negativo, não numérico, mês fora da janela, chave ruim) é recusado", async () => {
    const tenta = (informadas: Record<string, unknown>) => somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario, informadas });
    await expect(tenta({ "2027-01": -1 })).rejects.toMatchObject({ status: 400 });
    await expect(tenta({ "2027-01": Number.NaN })).rejects.toMatchObject({ status: 400 });
    await expect(tenta({ "2027-01": "10" })).rejects.toMatchObject({ status: 400 });
    await expect(tenta({ "2026-06": 10 })).rejects.toMatchObject({ status: 400 });
    await expect(tenta({ jan: 10 })).rejects.toMatchObject({ status: 400 });
  });

  test("recibo já acima do devido: nada a somar, não grava", async () => {
    vi.mocked(mapaCombinados).mockResolvedValue(new Map([["e1", 3000]]));
    vi.mocked(gorjetasDaCompetencia).mockResolvedValue(apuracaoDe(0));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(r.aplicado).toBe(false);
    expect(r.previa.complemento).toBe(0);
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
  });

  test("gorjeta paga na rescisão não entra; erro de apuração vira mês ausente com aviso", async () => {
    vi.mocked(gorjetasDaCompetencia)
      .mockResolvedValueOnce(new Map([["e1", { noPeriodo: true, gorjetaLiquida: 900, pagoNaRescisao: true }]]))
      .mockRejectedValueOnce(new Error("faturamento indisponível"))
      .mockResolvedValue(apuracaoDe(1500));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.meses[0]).toMatchObject({ valor: 0, origem: "APURACAO" });
    expect(r.previa.meses[1]).toMatchObject({ valor: null, origem: "AUSENTE" });
    expect(r.previa.avisos.join(" ")).toContain("faturamento indisponível");
  });

  test("período do mês do gozo fechado: recusa ao aplicar", async () => {
    vi.mocked(assertPeriodWritableForDate).mockRejectedValueOnce(new Error("Período fechado."));
    await expect(somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario })).rejects.toMatchObject({ status: 400 });
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
  });
});

describe("férias fracionadas", () => {
  test("recibo de 14 dias: complemento proporcional e aviso de abono", async () => {
    db.payrollItem.findFirst.mockResolvedValue(titulo({ amount: 2800, details: { recibo: { hash: "h", liquido: 2800, proventos: 2800, descontos: 0, dias: 14 } } }));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.remuneracao).toBe(4666.67);
    expect(r.previa.complemento).toBe(1866.67);
    expect(r.previa.avisos.join(" ")).toContain("14/30");
  });
});

describe("tabela única de gorjeta informada", () => {
  test("lê da tabela: mês sem apuração é preenchido pelo valor guardado", async () => {
    vi.mocked(gorjetasDaCompetencia).mockResolvedValue(null);
    db.gorjetaIntegralInformada.findMany.mockResolvedValue([{ competencia: "2027-05", valor: 2400 }]);
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.mediaGorjeta).toBe(2400);
    expect(db.gorjetaIntegralInformada.upsert).not.toHaveBeenCalled(); // prévia não grava
  });

  test("ao aplicar, grava na tabela os meses informados (também sobre mês com apuração)", async () => {
    vi.mocked(gorjetasDaCompetencia).mockImplementation(async (_a, m) => (m === 5 ? null : apuracaoDe(1500)));
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario, informadas: { "2027-05": 2000, "2027-03": 7 } });
    const chamadas = db.gorjetaIntegralInformada.upsert.mock.calls.map((c: Array<{ where: { employeeId_competencia: { competencia: string } }; create: { valor: number } }>) => [c[0].where.employeeId_competencia.competencia, c[0].create.valor]);
    expect(chamadas).toEqual([["2027-03", 7], ["2027-05", 2000]]);
  });

  test("legado em details do título é migrado para a tabela ao reaplicar", async () => {
    vi.mocked(gorjetasDaCompetencia).mockResolvedValue(null);
    db.payrollItem.findFirst.mockResolvedValue(titulo({
      details: { ...baseDetails(), feriasCombinado: { meses: [{ chave: "2027-05", valor: 3000, origem: "INFORMADA" }] } },
    }));
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario });
    expect(db.gorjetaIntegralInformada.upsert).toHaveBeenCalledTimes(1);
  });
});

describe("informado vale sobre a apuração (regra do Eli, 19/11/2026)", () => {
  const meses5 = (m: number) => (m === 5 ? apuracaoDe(2016.17) : apuracaoDe(1500));

  test("mês com apuração > 0 e informado: vale o informado e a apuração fica como referência", async () => {
    vi.mocked(gorjetasDaCompetencia).mockImplementation(async (_a, m) => meses5(m));
    db.gorjetaIntegralInformada.findMany.mockResolvedValue([{ competencia: "2027-05", valor: 2593.97 }]);
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.meses.find((m) => m.chave === "2027-05")).toMatchObject({ valor: 2593.97, origem: "INFORMADA", apuracaoErp: 2016.17 });
    expect(r.previa.meses.find((m) => m.chave === "2027-04")).toMatchObject({ valor: 1500, origem: "APURACAO", apuracaoErp: 1500 });
    expect(r.previa.avisos.join(" ")).toContain("valeu o informado");
  });

  test("mês com apuração 0,00 e informado 1.392,45: vale o informado", async () => {
    vi.mocked(gorjetasDaCompetencia).mockImplementation(async (_a, m) => (m === 5 ? apuracaoDe(0) : apuracaoDe(1500)));
    db.gorjetaIntegralInformada.findMany.mockResolvedValue([{ competencia: "2027-05", valor: 1392.45 }]);
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.meses.find((m) => m.chave === "2027-05")).toMatchObject({ valor: 1392.45, origem: "INFORMADA", apuracaoErp: 0 });
    expect(r.previa.mediaGorjeta).toBe(1491.04); // (11 × 1.500 + 1.392,45) ÷ 12
  });

  test("apuração 0,00 sem informado: continua zero da apuração", async () => {
    vi.mocked(gorjetasDaCompetencia).mockImplementation(async (_a, m) => (m === 5 ? apuracaoDe(0) : apuracaoDe(1500)));
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.meses.find((m) => m.chave === "2027-05")).toMatchObject({ valor: 0, origem: "APURACAO" });
  });

  test("apagar o campo (null) volta a usar a apuração e remove da tabela ao aplicar", async () => {
    vi.mocked(gorjetasDaCompetencia).mockImplementation(async (_a, m) => meses5(m));
    db.gorjetaIntegralInformada.findMany.mockResolvedValue([{ competencia: "2027-05", valor: 2593.97 }]);
    const previa = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario, informadas: { "2027-05": null } });
    expect(previa.previa.meses.find((m) => m.chave === "2027-05")).toMatchObject({ valor: 2016.17, origem: "APURACAO" });
    expect(db.gorjetaIntegralInformada.deleteMany).not.toHaveBeenCalled(); // prévia não grava
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario, informadas: { "2027-05": null } });
    expect(db.gorjetaIntegralInformada.deleteMany).toHaveBeenCalledWith({ where: { employeeId: "e1", competencia: { in: ["2027-05"] } } });
    expect(db.gorjetaIntegralInformada.upsert).not.toHaveBeenCalled();
  });

  test("ao aplicar, grava na tabela o informado que valeu sobre a apuração", async () => {
    vi.mocked(gorjetasDaCompetencia).mockImplementation(async (_a, m) => meses5(m));
    await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: true, usuario, informadas: { "2027-05": 2593.97 } });
    expect(db.gorjetaIntegralInformada.upsert).toHaveBeenCalledTimes(1);
  });
});

// Corte do Eli (19/11/2026): antes de 09/2026 a apuração do ERP não vale para a gorjeta do combinado; só o valor informado.
describe("corte da apuração do ERP (antes de 09/2026)", () => {
  const gozo2027 = () => titulo({ periodStart: new Date("2027-01-10T00:00:00Z") }); // janela 2026-01..2026-12
  test("meses antes de setembro sem informado: AUSENTE, com a apuração só como referência e aviso pedindo para informar", async () => {
    db.payrollItem.findFirst.mockResolvedValue(gozo2027());
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.meses.find((m) => m.chave === "2026-08")).toMatchObject({ valor: null, origem: "AUSENTE", apuracaoErp: 1500 });
    expect(r.previa.meses.find((m) => m.chave === "2026-09")).toMatchObject({ valor: 1500, origem: "APURACAO" });
    expect(r.previa.mesesContados).toBe(4); // set–dez
    expect(r.previa.avisos.join(" ")).toContain("2026-08: antes de 09/2026 a apuração do ERP");
  });

  test("julho 1.392,45 e agosto 2.593,97 informados entram; os demais meses antes de setembro seguem fora", async () => {
    db.payrollItem.findFirst.mockResolvedValue(gozo2027());
    db.gorjetaIntegralInformada.findMany.mockResolvedValue([{ competencia: "2026-07", valor: 1392.45 }, { competencia: "2026-08", valor: 2593.97 }]);
    const r = await somarCombinadoAFerias({ payrollItemId: "f1", aplicar: false, usuario });
    expect(r.previa.mesesContados).toBe(6);
    expect(r.previa.mediaGorjeta).toBe(1664.4); // (1.392,45 + 2.593,97 + 4 × 1.500) ÷ 6
  });
});
