import { describe, expect, test } from "vitest";
import type { ProgramacaoFerias } from "../../../../api/client";
import { mudancaNaEscala } from "../escala";

const programacao = (extra: Partial<ProgramacaoFerias> = {}): ProgramacaoFerias => ({
  id: "f1", aquisitivoInicio: "2025-03-01", gozoInicio: "2027-01-04", gozoFim: "2027-02-02", dias: 30, diasAbono: 0,
  status: "PROGRAMADA", observacao: null, passouDaData: false, ...extra,
});
const pagamento = { id: "t1", valor: 100, vencimento: "2027-01-02", pago: false, inicio: "2027-01-04", fim: "2027-02-02" };

describe("mudancaNaEscala", () => {
  test("datas novas com título em aberto: diz o antes e o depois, inclusive o vencimento", () => {
    expect(mudancaNaEscala(programacao({ pagamento }), { gozoInicio: "2027-01-11", dias: 30 })).toEqual({
      tituloId: "t1",
      solto: false,
      de: { inicio: "2027-01-04", fim: "2027-02-02", vencimento: "2027-01-02" },
      para: { inicio: "2027-01-11", fim: "2027-02-09", vencimento: "2027-01-09" },
    });
  });

  test("não pergunta sem mudança de datas, sem título ou com o título pago", () => {
    expect(mudancaNaEscala(programacao({ pagamento }), { gozoInicio: "2027-01-04", dias: 30 })).toBeNull();
    expect(mudancaNaEscala(programacao(), { gozoInicio: "2027-01-11", dias: 30 })).toBeNull();
    expect(mudancaNaEscala(programacao({ pagamento: { ...pagamento, pago: true } }), { gozoInicio: "2027-01-11", dias: 30 })).toBeNull();
  });

  test("título que já ficou para trás é oferecido mesmo sem mexer nas datas", () => {
    const atrasada = programacao({ gozoInicio: "2027-01-11", tituloEmOutraData: { id: "t1", inicio: "2027-01-04", fim: "2027-02-02", vencimento: "2027-01-02" } });
    expect(mudancaNaEscala(atrasada, { gozoInicio: "2027-01-11", dias: 30 })?.para.inicio).toBe("2027-01-11");
  });
});
