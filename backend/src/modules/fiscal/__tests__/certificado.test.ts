import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { CertificadoInvalido, lerCertificado } from "../certificado.js";

// Certificados autoassinados gerados só para teste, com empresa e CNPJ fictícios.
const arquivo = (nome: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${nome}`, import.meta.url)));
const SENHA_DO_TESTE = "senha-de-teste";

describe("leitura do certificado A1", () => {
  test("lê titular, CNPJ do CN, validade e impressão digital", () => {
    const lido = lerCertificado(arquivo("teste-valido.pfx"), SENHA_DO_TESTE);
    expect(lido).toMatchObject({ titular: "EMPRESA FICTICIA DE TESTE LTDA", cnpj: "11222333000181" });
    expect(lido.validoAte.getTime()).toBeGreaterThan(lido.validoDe.getTime());
    expect(lido.impressaoDigital).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  test("senha errada e arquivo que não é certificado têm mensagens próprias", () => {
    expect(() => lerCertificado(arquivo("teste-valido.pfx"), "errada")).toThrow(new CertificadoInvalido("Senha do certificado incorreta."));
    expect(() => lerCertificado(Buffer.from("não é um pfx"), "x")).toThrow(/não é um certificado A1/);
  });

  test("o vencido é lido (quem recusa é o serviço)", () => {
    expect(lerCertificado(arquivo("teste-vencido.pfx"), SENHA_DO_TESTE).validoAte.toISOString()).toBe("2021-01-01T00:00:00.000Z");
  });
});
