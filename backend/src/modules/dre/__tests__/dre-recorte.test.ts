import { describe, expect, it } from "vitest";
import { chaveDoDia, mesmoDiaMesesAntes, periodoEmAndamento, rotuloDoRecorte } from "../dre-recorte.js";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const fim = (s: string) => new Date(`${s}T23:59:59.999Z`);

describe("recorte do período em andamento", () => {
  it("só vale enquanto o período não acabou", () => {
    expect(periodoEmAndamento(d("2026-12-01"), fim("2026-12-31"), "2026-12-09")).toBe(true);
    expect(periodoEmAndamento(d("2026-12-01"), fim("2026-12-31"), "2026-12-31")).toBe(true);
    expect(periodoEmAndamento(d("2026-12-01"), fim("2026-12-31"), "2027-01-01")).toBe(false);
    expect(periodoEmAndamento(d("2026-11-01"), fim("2026-11-30"), "2026-12-09")).toBe(false);
    expect(periodoEmAndamento(d("2027-01-01"), fim("2027-01-31"), "2026-12-09")).toBe(false);
  });

  it("leva o mesmo dia para o mês anterior e para o ano anterior", () => {
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2026-12-09"), 1))).toBe("2026-11-09");
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2026-12-09"), 12))).toBe("2025-12-09");
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2026-12-09"), 3))).toBe("2026-09-09");
  });

  it("atravessa a virada de ano e limita meses mais curtos", () => {
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2027-01-05"), 1))).toBe("2026-12-05");
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2027-03-31"), 1))).toBe("2027-02-28");
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2028-03-30"), 1))).toBe("2028-02-29");
    expect(chaveDoDia(mesmoDiaMesesAntes(fim("2026-11-30"), 1))).toBe("2026-10-30");
  });

  it("rotula o trecho comparado", () => {
    expect(rotuloDoRecorte(d("2026-11-01"), fim("2026-11-09"), false)).toBe("01–09/11");
    expect(rotuloDoRecorte(d("2025-12-01"), fim("2025-12-09"), true)).toBe("01–09/12/2025");
    expect(rotuloDoRecorte(d("2026-07-01"), fim("2026-09-09"), false)).toBe("01/07–09/09");
  });
});
