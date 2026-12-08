import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { digitoVerificador, montarChave, sortearCodigoNumerico } from "../nfce/chave.js";
import { anoMesDeSaoPaulo, dataHoraFiscal, diaDeSaoPaulo } from "../nfce/datas.js";
import { digestEmHexadecimal, montarQrCode } from "../nfce/qrcode.js";
import { decimalVariavel, textoFiscal } from "../nfce/xml.js";

describe("chave de acesso", () => {
  test("dígito verificador módulo 11 (pesos 2 a 9 da direita para a esquerda)", () => {
    // 43 uns: 5 ciclos completos (5 × 44) + 2 + 3 + 4 = 229; 229 mod 11 = 9; DV = 11 − 9 = 2.
    expect(digitoVerificador("1".repeat(43))).toBe(2);
    // Resto 0 ou 1 dá DV 0.
    expect(digitoVerificador("0".repeat(43))).toBe(0);
    expect(() => digitoVerificador("123")).toThrow(RangeError);
  });

  test("monta as 44 posições na ordem do leiaute", () => {
    const { chave, digito } = montarChave({
      cnpj: "11222333000181", emissao: new Date("2026-12-07T15:30:00-03:00"), serie: 1, numero: 42, tipoEmissao: 1, codigoNumerico: "40718325",
    });
    expect(chave).toHaveLength(44);
    expect(chave.slice(0, 2)).toBe("35");
    expect(chave.slice(2, 6)).toBe("2612");
    expect(chave.slice(6, 20)).toBe("11222333000181");
    expect(chave.slice(20, 22)).toBe("65");
    expect(chave.slice(22, 25)).toBe("001");
    expect(chave.slice(25, 34)).toBe("000000042");
    expect(chave.slice(34, 35)).toBe("1");
    expect(chave.slice(35, 43)).toBe("40718325");
    expect(Number(chave[43])).toBe(digito);
    expect(digitoVerificador(chave.slice(0, 43))).toBe(digito);
  });

  test("ano/mês da chave segue o fuso de São Paulo, não o UTC", () => {
    // 01/01/2027 01:00 UTC ainda é 31/12/2026 em São Paulo.
    expect(anoMesDeSaoPaulo(new Date("2027-01-01T01:00:00Z"))).toBe("2612");
    expect(diaDeSaoPaulo(new Date("2027-01-01T01:00:00Z"))).toBe("31");
  });

  test("recusa partes fora do leiaute", () => {
    const base = { cnpj: "11222333000181", emissao: new Date(), serie: 1, numero: 1, tipoEmissao: 1 as const, codigoNumerico: "40718325" };
    expect(() => montarChave({ ...base, cnpj: "123" })).toThrow(RangeError);
    expect(() => montarChave({ ...base, serie: 1000 })).toThrow(RangeError);
    expect(() => montarChave({ ...base, numero: 0 })).toThrow(RangeError);
    expect(() => montarChave({ ...base, codigoNumerico: "1234" })).toThrow(RangeError);
  });

  test("código numérico tem 8 dígitos e nunca repete o número da nota", () => {
    for (let i = 0; i < 200; i += 1) {
      const c = sortearCodigoNumerico(i);
      expect(c).toMatch(/^\d{8}$/);
      expect(Number(c)).not.toBe(i);
    }
  });
});

describe("datas e textos do XML", () => {
  test("data com fuso no formato do leiaute", () => {
    expect(dataHoraFiscal(new Date("2026-12-07T18:30:05Z"))).toBe("2026-12-07T15:30:05-03:00");
    expect(() => dataHoraFiscal(new Date("x"))).toThrow(RangeError);
  });

  test("texto livre fica no padrão do leiaute: sem emoji, sem espaços sobrando, aspas e travessões simples", () => {
    expect(textoFiscal("  Café   “especial” – 🍝 com\tqueijo  ", 120)).toBe("Café \"especial\" - com queijo");
    expect(textoFiscal("abcdef", 3)).toBe("abc");
    expect(textoFiscal("ab   c", 3)).toBe("ab");
  });

  test("decimais variáveis: sem zeros sobrando, até o máximo de casas", () => {
    expect(decimalVariavel("1", 0, 4)).toBe("1");
    expect(decimalVariavel("0.4320", 0, 4)).toBe("0.432");
    expect(decimalVariavel("39.9", 2, 10)).toBe("39.90");
    expect(decimalVariavel("12.333333333333", 2, 10)).toBe("12.3333333333");
  });
});

describe("QR Code v2", () => {
  const chave = "3".repeat(44);
  const csc = { id: "000002", codigo: "CSCDETESTE" };
  const sha1 = (t: string) => createHash("sha1").update(t).digest("hex").toUpperCase();

  test("online: chave|2|ambiente|id do CSC sem zeros|hash", () => {
    const { qrCode, urlChave } = montarQrCode({ chave, ambiente: "HOMOLOGACAO", csc });
    const semHash = `${chave}|2|2|2`;
    expect(qrCode).toBe(`https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode?p=${semHash}|${sha1(semHash + "CSCDETESTE")}`);
    expect(urlChave).toBe("https://www.homologacao.nfce.fazenda.sp.gov.br/consulta");
  });

  test("produção usa o endereço de produção e ambiente 1", () => {
    const { qrCode } = montarQrCode({ chave, ambiente: "PRODUCAO", csc });
    expect(qrCode.startsWith(`https://www.nfce.fazenda.sp.gov.br/qrcode?p=${chave}|2|1|2|`)).toBe(true);
  });

  test("offline leva dia, valor e o DigestValue em hexadecimal", () => {
    const { qrCode } = montarQrCode({ chave, ambiente: "HOMOLOGACAO", csc, offline: { diaEmissao: "07", valorNota: "39.90", digestValue: "abc=" } });
    const semHash = `${chave}|2|2|07|39.90|${digestEmHexadecimal("abc=")}|2`;
    expect(digestEmHexadecimal("abc=")).toBe("6162633D");
    expect(qrCode.endsWith(`?p=${semHash}|${sha1(semHash + "CSCDETESTE")}`)).toBe(true);
  });

  test("recusa chave ou CSC inválidos", () => {
    expect(() => montarQrCode({ chave: "123", ambiente: "HOMOLOGACAO", csc })).toThrow(RangeError);
    expect(() => montarQrCode({ chave, ambiente: "HOMOLOGACAO", csc: { id: "abc", codigo: "x" } })).toThrow(RangeError);
    expect(() => montarQrCode({ chave, ambiente: "HOMOLOGACAO", csc: { id: "1", codigo: "" } })).toThrow(RangeError);
  });
});
