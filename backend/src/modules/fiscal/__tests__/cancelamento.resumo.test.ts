import { describe, expect, test } from "vitest";

import { conferirSubstituicao } from "../nfce/evento-substituicao.js";
import { gerarNfce } from "../nfce/nota.js";
import { NotaSemResumo, resumirNota } from "../nfce/resumo-nota.js";
import type { PedidoFiscal } from "../nfce/tipos.js";
import { CSC_DE_TESTE, credencialDeTeste, item, pedido } from "./nfce.exemplos.js";

const credencial = credencialDeTeste();
const gerar = (p: PedidoFiscal) => gerarNfce(p, credencial, CSC_DE_TESTE);
const contingencia = { inicio: new Date("2026-12-07T15:00:00-03:00"), justificativa: "Sem resposta da SEFAZ por mais de um minuto" };
const autorizada = new Date("2026-12-07T15:31:00-03:00");

describe("resumo da nota para a substituição", () => {
  test("lê chave, totais, destinatário e itens do XML gerado", async () => {
    const n = await gerar(pedido({ consumidor: { cpf: "52998224725" }, itens: [item({ codigo: "101" }), item({ codigo: "103", descricao: "Café", valorBruto: "11.00", quantidade: "2", valorUnitario: "5.50" })], pagamentos: [{ forma: "DEBITO", valor: "50.90" }] }));
    const r = resumirNota(n.xml, autorizada);
    expect(r.chave).toBe(n.chave);
    expect(r.destinatario).toBe("52998224725");
    expect(r.itens.map((i) => i.codigo)).toEqual(["101", "103"]);
    expect(r.valorTotal).toBe("50.90");
    expect(r.autorizadaEm).toBe(autorizada);
    expect(r.emitidaEm.toISOString()).toBe("2026-12-07T18:30:00.000Z");
  }, 30_000);

  test("a nota normal e a refeita em contingência, mesma venda, passam na conferência", async () => {
    const venda = { itens: [item()], pagamentos: [{ forma: "DEBITO" as const, valor: "39.90" }] };
    const original = await gerar(pedido({ ...venda, numero: 10 }));
    const substituta = await gerar(pedido({ ...venda, numero: 11, contingencia }));
    const problemas = conferirSubstituicao(resumirNota(original.xml, autorizada), resumirNota(substituta.xml, null), new Date("2026-12-07T19:00:00Z"));
    expect(problemas).toEqual([]);
  }, 30_000);

  test("venda diferente na substituta é apontada", async () => {
    const original = await gerar(pedido({ numero: 10 }));
    const outra = await gerar(pedido({ numero: 11, contingencia, itens: [item({ codigo: "999" })] }));
    const problemas = conferirSubstituicao(resumirNota(original.xml, autorizada), resumirNota(outra.xml, null), new Date("2026-12-07T19:00:00Z"));
    expect(problemas.join(" ")).toMatch(/919/);
  }, 30_000);

  test("XML sem chave, sem totais ou sem itens é recusado", () => {
    expect(() => resumirNota("<NFe/>", null)).toThrow(NotaSemResumo);
  });
});
