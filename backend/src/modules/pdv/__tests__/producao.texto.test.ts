import { describe, expect, test } from "vitest";

import { comoTextoSimples, montarComanda, quantidadeNaComanda, quebrar } from "../producao/comanda.texto.js";
import { emEscPos, semAcento } from "../producao/escpos.js";
import { enderecoDaRedeLocal } from "../producao/impressora.js";

const EM = new Date("2026-12-08T23:15:00Z"); // 20:15 em São Paulo

describe("comanda de produção", () => {
  test("cabeçalho com ambiente, mesa, hora e quem lançou; itens com adicionais e observação", () => {
    const texto = comoTextoSimples(montarComanda({
      tipo: "PRODUCAO", ambiente: "Cozinha", mesa: 12, comanda: 34, quem: "Ana", em: EM,
      itens: [{ quantidade: "2.0000", unidade: "UN", descricao: "Picanha na chapa", modificadores: ["Ao ponto"], observacao: "sem cebola" }],
    }));
    expect(texto.split("\n").slice(0, 4)).toEqual(["COZINHA", "PRODUCAO", "MESA 12", "08/12 20:15 · Ana"]);
    expect(texto).toContain("2 x Picanha na chapa\n    + Ao ponto\n    Obs: sem cebola");
  });

  test("posição na mesa sai embaixo do item; sem posição, nada muda", () => {
    const item = { quantidade: "1.0000", unidade: "UN" as const, descricao: "Risoto", modificadores: [], observacao: null };
    const texto = comoTextoSimples(montarComanda({ tipo: "PRODUCAO", ambiente: "Cozinha", mesa: 2, comanda: 1, quem: null, em: EM, itens: [{ ...item, posicao: 4 }, item] }));
    expect(texto).toContain("1 x Risoto\n    Posição 4\n1 x Risoto\n");
    const comFicha = comoTextoSimples(montarComanda({ tipo: "PRODUCAO", ambiente: "Cozinha", mesa: 2, comanda: 2, quem: null, em: EM, itens: [{ ...item, ficha: 57 }] }));
    expect(comFicha).toContain("1 x Risoto\n    Ficha 57\n");
  });

  test("balcão, peso em kg e cancelamento com motivo", () => {
    const texto = comoTextoSimples(montarComanda({
      tipo: "CANCELAMENTO", ambiente: "Buffet", mesa: null, comanda: 7, quem: null, em: EM, motivo: "cliente desistiu",
      itens: [{ quantidade: "0.3500", unidade: "KG", descricao: "Buffet por quilo", modificadores: [], observacao: null }],
    }));
    expect(texto).toContain("*** CANCELAMENTO ***\nBALCAO 7\n08/12 20:15\n");
    expect(texto).toContain("0,350 kg Buffet por quilo");
    expect(texto.trimEnd().endsWith("Motivo: cliente desistiu")).toBe(true);
  });

  test("linha longa quebra em 42 colunas com recuo", () => {
    const linhas = quebrar("1 x Risoto de cogumelos frescos com parmesão e trufa negra ralada na hora", 42, "   ");
    expect(linhas.every((l) => l.length <= 42)).toBe(true);
    expect(linhas[1].startsWith("   ")).toBe(true);
    expect(quebrar("x".repeat(50)).map((l) => l.length)).toEqual([42, 8]);
    expect(quantidadeNaComanda("3.0000", "PESSOA")).toBe("3 x");
  });

  test("ESC/POS: sem acento, cabeçalho grande e corte", () => {
    expect(semAcento("Ação · Pão")).toBe("Acao - Pao");
    const bytes = emEscPos({ linhas: [{ texto: "Cozinha", grande: true }, { texto: "1 x Feijão" }] }, true);
    const ascii = bytes.toString("latin1");
    expect(ascii).toContain("** 2a VIA **");
    expect(ascii).toContain("1 x Feijao");
    expect(ascii).toContain("\x1d\x21\x11"); // tamanho duplo
    expect([...bytes.subarray(-4)]).toEqual([0x1d, 0x56, 0x42, 0]);
  });

  test("só IP da rede local", () => {
    for (const ok of ["192.168.0.50", "10.0.0.9", "172.16.1.1", "172.31.255.255", "127.0.0.1"]) expect(enderecoDaRedeLocal(ok)).toBe(true);
    for (const nao of ["8.8.8.8", "172.32.0.1", "192.169.0.1", "cozinha.local", "192.168.0.256", "", "::1", "010.1.2.3", "192.168.00.5", "0x7f.0.0.1"]) expect(enderecoDaRedeLocal(nao)).toBe(false);
  });
});
