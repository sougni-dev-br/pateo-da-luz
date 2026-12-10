import { describe, expect, test } from "vitest";
import { agruparPorDia, calcularDia } from "../agile-sync.service.js";
import { agileSyncPayloadSchema } from "../agile-sync.types.js";

// Credito e debito separados por turno no Caixa Operacional Diario. O "Cartao" do turno
// continua sendo credito + debito, para nada que ja o le quebrar.
const DIA = "2026-08-19";
const venda = (nr: string, turno: string) => ({
  nrseqvenda: nr, dt_movimento: DIA, turno, situacao_da_venda: "RECEBIDA", qtd_pessoas: 2, vl_total: 300
});
const pgto = (nr: string, seq: string, turno: string, meio: string, valor: number, situacao = "RECEBIDA") => ({
  nrseqvenda: nr, nrseqpgto: seq, dt_movimento: DIA, turno, situacao_da_venda: situacao, meio_pagamento: meio, vl_recebido: valor
});

function diaDe(pagamentos: ReturnType<typeof pgto>[], vendas = [venda("1", "Almoço"), venda("2", "Jantar")]) {
  const payload = agileSyncPayloadSchema.parse({ periodoInicio: DIA, periodoFim: DIA, vendas, pagamentos, itens: [] });
  const { dias } = agruparPorDia(payload);
  return calcularDia(dias.get(DIA)!);
}

describe("calcularDia — credito e debito por turno", () => {
  test("separa credito e debito em cada turno e o Cartao do turno e a soma dos dois", () => {
    const dia = diaDe([
      pgto("1", "1", "Almoço", "CRÉDITO STONE", 120.1),
      pgto("1", "2", "Almoço", "Débito Sicredi", 80.2),
      pgto("1", "3", "Almoço", "DINHEIRO", 99.7),
      pgto("2", "4", "Jantar", "Credito Sicredi", 200),
      pgto("2", "5", "Jantar", "credito stone", 50.05),
      pgto("2", "6", "Jantar", "PIX", 49.95)
    ]);

    expect(dia.shift1Credit).toBe(120.1);
    expect(dia.shift1Debit).toBe(80.2);
    expect(dia.shift1Card).toBe(200.3);
    expect(dia.shift2Credit).toBe(250.05);
    expect(dia.shift2Debit).toBe(0);
    expect(dia.shift2Card).toBe(250.05);
    expect(dia.shift1Cash).toBe(99.7);
    expect(dia.shift2Pix).toBe(49.95);
  });

  test("os totais do dia continuam batendo com a soma dos turnos", () => {
    const dia = diaDe([
      pgto("1", "1", "Almoço", "CREDITO", 10),
      pgto("1", "2", "Almoço", "DEBITO", 20),
      pgto("2", "3", "Jantar", "CREDITO", 30),
      pgto("2", "4", "Jantar", "DEBITO", 40)
    ]);

    expect(dia.creditAmount).toBe(40);
    expect(dia.debitAmount).toBe(60);
    expect(dia.shift1Credit! + dia.shift2Credit!).toBe(dia.creditAmount);
    expect(dia.shift1Debit! + dia.shift2Debit!).toBe(dia.debitAmount);
  });

  test("dia sem cartao grava zero, nao vazio: o sync sabe que nao houve cartao", () => {
    const dia = diaDe([pgto("1", "1", "Almoço", "DINHEIRO", 300)]);

    expect(dia.shift1Credit).toBe(0);
    expect(dia.shift1Debit).toBe(0);
    expect(dia.shift2Credit).toBe(0);
    expect(dia.shift2Debit).toBe(0);
  });

  test("pagamento de venda cancelada e turno fora de Almoco/Jantar nao entram no turno", () => {
    const dia = diaDe(
      [
        pgto("1", "1", "Almoço", "CREDITO", 100),
        pgto("3", "2", "Almoço", "CREDITO", 999, "CANCELADA"),
        pgto("4", "3", "Madrugada", "DEBITO", 50)
      ],
      [venda("1", "Almoço"), { ...venda("3", "Almoço"), situacao_da_venda: "CANCELADA" }, venda("4", "Madrugada")]
    );

    expect(dia.shift1Credit).toBe(100);
    expect(dia.shift1Debit).toBe(0);
    expect(dia.shift2Debit).toBe(0);
    expect(dia.debitAmount).toBe(50);
  });

  test("arredonda centavo a centavo (soma de flutuantes)", () => {
    const dia = diaDe([
      pgto("1", "1", "Almoço", "CREDITO", 0.1),
      pgto("1", "2", "Almoço", "CREDITO", 0.2)
    ]);

    expect(dia.shift1Credit).toBe(0.3);
  });
});
