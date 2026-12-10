import { describe, expect, test } from "vitest";
import { dataBr, numeroDeRegistro, valorDoCampo } from "./vinculosFormato";

describe("vinculosFormato", () => {
  test("lê o campo com máscara", () => {
    expect(valorDoCampo("3.000,50")).toBe(3000.5);
    expect(valorDoCampo("")).toBe(0);
  });
  test("formata data sem fuso e o número de registro", () => {
    expect(dataBr("2024-06-15")).toBe("15/06/2024");
    expect(dataBr(null)).toBe("—");
    expect(numeroDeRegistro(7)).toBe("0007");
  });
});
