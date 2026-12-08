import { gzipSync } from "node:zlib";

import { describe, expect, test } from "vitest";

import { celula, digitos, intervaloDoMes, pastaDoAmbiente } from "../emissao/exportacao.service.js";
import { crc32, deflateDoGzip, montarZip } from "../zip.js";
import { lerZip } from "./zip.leitor.js";

describe("zip da exportação", () => {
  test("CRC-32 do valor de referência", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
    expect(crc32(Buffer.alloc(0))).toBe(0);
  });

  test("lê de volta nomes com acento, pastas e conteúdo (vazio, texto e binário)", () => {
    const binario = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 37) % 256));
    const zip = montarZip([
      { nome: "producao/NFCe-35261200000000000000650010000000011000000019.xml", dados: Buffer.from("<nfeProc/>"), data: new Date("2026-12-08T15:00:00Z") },
      { nome: "lacunas-2026-12.csv", dados: Buffer.from("Série;Número\r\n", "utf8"), data: new Date("2026-12-08T15:00:00Z") },
      { nome: "vazio.txt", dados: Buffer.alloc(0), data: new Date("2026-12-08T15:00:00Z") },
      { nome: "bin.dat", dados: binario, data: new Date("1970-01-01T00:00:00Z") },
    ]);
    const lido = lerZip(zip);
    expect(lido.map((e) => e.nome)).toEqual(["producao/NFCe-35261200000000000000650010000000011000000019.xml", "lacunas-2026-12.csv", "vazio.txt", "bin.dat"]);
    expect(lido.every((e) => e.utf8)).toBe(true);
    expect(lido[1].dados.toString("utf8")).toBe("Série;Número\r\n");
    expect(lido[2].dados.length).toBe(0);
    expect(lido[3].dados.equals(binario)).toBe(true);
  });

  test("recusa nome que sairia da pasta do zip", () => {
    const data = new Date();
    expect(() => montarZip([{ nome: "../fora.xml", dados: Buffer.alloc(1), data }])).toThrow(/Nome inválido/);
    expect(() => montarZip([{ nome: "/absoluto.xml", dados: Buffer.alloc(1), data }])).toThrow(/Nome inválido/);
  });
  test("data DOS no horário de Brasília (30/11 23:59:59 de -03:00; segundos de 2 em 2)", () => {
    const [e] = lerZip(montarZip([{ nome: "a.txt", dados: Buffer.from("a"), data: new Date("2026-12-01T02:59:59Z") }]));
    expect({ h: e.hora >> 11, min: (e.hora >> 5) & 63, s: (e.hora & 31) * 2 }).toEqual({ h: 23, min: 59, s: 58 });
    expect({ ano: (e.dia >> 9) + 1980, mes: (e.dia >> 5) & 15, dia: e.dia & 31 }).toEqual({ ano: 2026, mes: 11, dia: 30 });
  });

  test("o gzip do banco entra no zip sem descomprimir, e o que não é gzip simples fica de fora", () => {
    const xml = Buffer.from(`<nfeProc>${"<det>item</det>".repeat(300)}</nfeProc>`, "utf8");
    const gz = gzipSync(xml);
    const comprimido = deflateDoGzip(gz)!;
    expect(comprimido).toMatchObject({ crc: crc32(xml), tamanho: xml.length });
    const [e] = lerZip(montarZip([{ nome: "producao/NFCe-x.xml", comprimido, data: new Date() }]));
    expect(e.dados.equals(xml)).toBe(true);
    const comNome = Buffer.from(gz); comNome[3] = 0x08; // FNAME: o cabeçalho deixa de ter 10 bytes
    expect(deflateDoGzip(comNome)).toBeNull();
    expect(deflateDoGzip(xml)).toBeNull();
  });
});

describe("planilhas e período da exportação", () => {
  test("pasta pelo ambiente: só produção tem valor fiscal", () => {
    expect(pastaDoAmbiente("PRODUCAO")).toBe("producao");
    expect(pastaDoAmbiente("HOMOLOGACAO")).toBe("homologacao-sem-valor-fiscal");
  });

  test("chave e protocolo vão como texto exato (o Excel cortaria em 15 dígitos); só dígitos são aceitos", () => {
    const chave = "35261211222333000181650010000000011000000019";
    expect(celula(digitos(chave))).toBe(`"=""${chave}"""`);
    expect(celula(digitos(null))).toBe("");
    expect(() => digitos("=HYPERLINK(1)")).toThrow();
  });

  test("o mês é de Brasília e dezembro vira janeiro", () => {
    expect(intervaloDoMes("2026-12")).toEqual({ inicio: new Date("2026-12-01T03:00:00Z"), fim: new Date("2027-01-01T03:00:00Z") });
    expect(intervaloDoMes("2026-02").fim).toEqual(new Date("2026-03-01T03:00:00Z"));
  });

  test("célula: fórmula vira texto; aspas, ponto e vírgula e quebra ficam entre aspas", () => {
    expect(celula("=1+1")).toBe("'=1+1");
    expect(celula("-5")).toBe("'-5");
    expect(celula("@SOMA")).toBe("'@SOMA");
    expect(celula('Rejeição: "x"; y')).toBe('"Rejeição: ""x""; y"');
    expect(celula("linha\r\noutra")).toBe('"linha\r\noutra"');
    expect(celula(12)).toBe("12");
  });
});
