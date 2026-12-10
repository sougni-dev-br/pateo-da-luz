// O comando do servidor da loja (A3, PR (c)): o que aceita, o que imprime e quem pode usar a emergência. Sem banco.
import { describe, expect, it, vi } from "vitest";

import { executarComando, type Operacoes } from "../loja/comando.js";

const vence = new Date("2026-01-10T15:30:00Z");

function operacoes(): Operacoes {
  return {
    instalar: vi.fn(async (nomes: string[]) => ({
      gestores: nomes.map((nome, i) => ({ pessoaId: `p${i}`, nome, codigo: `AAAA-BBB${i + 2}` })),
      pareamento: { codigo: "CCCC-DDDD", terminal: "Caixa" },
      expiraEm: vence,
    })),
    codigoDeEmergencia: vi.fn(async () => ({ pessoa: "Gestora Fictícia", codigo: "EEEE-FFFF", expiraEm: vence })),
    codigoDePareamento: vi.fn(async () => ({ codigo: "GGGG-HHHH", terminal: "Caixa", expiraEm: vence })),
  };
}

async function rodar(args: string[], { administrador = true, ops = operacoes() } = {}) {
  const linhas: string[] = [];
  const codigo = await executarComando(args, { operacoes: ops, ehAdministrador: () => administrador, escrever: (l) => linhas.push(l) });
  return { codigo, saida: linhas.join("\n"), ops };
}

describe("comando da loja", () => {
  it("instalar passa os dois nomes e mostra os códigos e a validade", async () => {
    const { codigo, saida, ops } = await rodar(["instalar", "--gestor", "Ana Fictícia", "--gestor", "Beto Fictício"]);
    expect(codigo).toBe(0);
    expect(ops.instalar).toHaveBeenCalledWith(["Ana Fictícia", "Beto Fictício"]);
    for (const texto of ["CCCC-DDDD", "AAAA-BBB2", "AAAA-BBB3", "Ana Fictícia", "10 minutos"]) expect(saida).toContain(texto);
  });

  it("emergência e pareamento exigem administrador do computador", async () => {
    for (const args of [["emergencia", "--gestor", "Ana"], ["parear"]]) {
      const { codigo, saida, ops } = await rodar(args, { administrador: false });
      expect(codigo).toBe(1);
      expect(saida).toMatch(/administrador/);
      expect(ops.codigoDeEmergencia).not.toHaveBeenCalled();
      expect(ops.codigoDePareamento).not.toHaveBeenCalled();
    }
    expect((await rodar(["emergencia", "--gestor", "Ana"])).saida).toContain("EEEE-FFFF");
    expect((await rodar(["parear"])).saida).toContain("GGGG-HHHH");
  });

  it("comando desconhecido, opção errada ou falta de nome mostram como usar, sem gravar", async () => {
    for (const args of [[], ["apagar"], ["emergencia"], ["instalar", "--outro", "x"]]) {
      const { codigo, saida, ops } = await rodar(args);
      expect(codigo).toBe(1);
      expect(saida).toContain("instalar --gestor");
      expect(ops.instalar).not.toHaveBeenCalled();
    }
  });

  it("erro da operação vira mensagem e código de saída 1", async () => {
    const ops = operacoes();
    vi.mocked(ops.instalar).mockRejectedValue(new Error("Este PDV já tem gestor."));
    const { codigo, saida } = await rodar(["instalar", "--gestor", "A", "--gestor", "B"], { ops });
    expect(codigo).toBe(1);
    expect(saida).toContain("Este PDV já tem gestor.");
  });
});
