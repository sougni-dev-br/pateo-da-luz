// As telas recarregam quando o programa da loja é de outra versão que a delas (plano da atualização, PR U1).
import { describe, expect, test, vi } from "vitest";

import { criarVigiaDeVersao } from "../versaoDoPdv";

function memoria() {
  const dados = new Map<string, string>();
  return { getItem: (c: string) => dados.get(c) ?? null, setItem: (c: string, v: string) => void dados.set(c, v) };
}

describe("vigia da versão", () => {
  test("servidor na mesma versão das telas não recarrega", () => {
    const recarregar = vi.fn();
    const conferir = criarVigiaDeVersao(recarregar, "1.0.0", memoria());
    conferir("1.0.0");
    conferir("1.0.0");
    expect(recarregar).not.toHaveBeenCalled();
  });

  // O aparelho que ficou sem falar com o servidor durante a troca: a primeira resposta já é a nova.
  test("a primeira resposta diferente da versão das telas já recarrega, uma vez só", () => {
    const recarregar = vi.fn();
    const conferir = criarVigiaDeVersao(recarregar, "1.0.0", memoria());
    conferir("1.1.0");
    conferir("1.1.0");
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  test("voltar para a versão anterior também recarrega", () => {
    const recarregar = vi.fn();
    criarVigiaDeVersao(recarregar, "1.1.0", memoria())("1.0.0");
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  test("se recarregar não trouxe as telas novas, não fica recarregando sem parar", () => {
    const recarregar = vi.fn();
    const mesmaAba = memoria();
    criarVigiaDeVersao(recarregar, "1.0.0", mesmaAba)("1.1.0");
    criarVigiaDeVersao(recarregar, "1.0.0", mesmaAba)("1.1.0");
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  test("servidor que não informa a versão não muda nada", () => {
    const recarregar = vi.fn();
    criarVigiaDeVersao(recarregar, "1.0.0", memoria())(undefined);
    expect(recarregar).not.toHaveBeenCalled();
  });

  test("telas sem versão gravada (ERP) nunca recarregam", () => {
    const recarregar = vi.fn();
    criarVigiaDeVersao(recarregar, undefined, memoria())("1.1.0");
    expect(recarregar).not.toHaveBeenCalled();
  });
});
