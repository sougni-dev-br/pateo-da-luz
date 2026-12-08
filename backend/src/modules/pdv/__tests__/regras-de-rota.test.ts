// Fase A1 (d): o PDV passou a decidir sozinho qual chave e qual ação cada rota pede (permissoes.ts, `regraDaRota`).
// A regra é cópia da do ERP (`resolvePermissionContext`); este teste compara as duas para TODA rota registrada no
// /pdv, no /pdv-aparelho e na gestão do aparelho (lida da pilha do Express), com o prefixo /pdv, como o aparelho confere.
import type { Request, Router } from "express";
import { describe, expect, test } from "vitest";

import { resolvePermissionContext } from "../../security/menu-permissions.js";
import { pdvAparelhoRouter } from "../pdv.acesso.js";
import { gestaoDoAparelho } from "../pdv.gestao.js";
import { regraDaRota } from "../permissoes.js";
import { pdvRouter } from "../pdv.routes.js";

type Camada = { route?: { path: string; methods: Record<string, boolean> } };

/** Rotas e métodos registrados, com os parâmetros preenchidos por um id fictício. */
function rotasDe(router: Router) {
  return (router.stack as Camada[]).flatMap((camada) => {
    if (!camada.route) return [];
    const caminho = `/pdv${camada.route.path.replace(/:[A-Za-z]+/g, "abc123")}`;
    return Object.keys(camada.route.methods).map((metodo) => ({ caminho, metodo: metodo.toUpperCase() }));
  });
}

const doErp = async (caminho: string, metodo: string) => {
  const contexto = await resolvePermissionContext({ path: caminho, method: metodo, query: {}, body: {} } as unknown as Request);
  return contexto ? { chave: contexto.menuId, acao: contexto.action } : null;
};

describe("A1: regra de rota do PDV igual à do ERP", () => {
  const rotas = [...rotasDe(pdvRouter), ...rotasDe(pdvAparelhoRouter), ...rotasDe(gestaoDoAparelho.router)];

  test("as duas pilhas têm rotas (o teste não passa vazio)", () => {
    expect(rotasDe(pdvRouter).length).toBeGreaterThan(60);
    expect(rotasDe(pdvAparelhoRouter).length).toBeGreaterThan(20);
    expect(rotasDe(gestaoDoAparelho.router).length).toBeGreaterThan(30);
  });

  test("toda rota registrada pede a mesma chave e a mesma ação", async () => {
    const diferentes: string[] = [];
    for (const { caminho, metodo } of rotas) {
      const pdv = regraDaRota(caminho, metodo);
      const erp = await doErp(caminho, metodo);
      if (JSON.stringify(pdv) !== JSON.stringify(erp)) diferentes.push(`${metodo} ${caminho}: PDV ${JSON.stringify(pdv)} × ERP ${JSON.stringify(erp)}`);
    }
    expect(diferentes).toEqual([]);
  });

  test("regras gerais por método e casos de borda", async () => {
    const casos: Array<[string, string]> = [
      ["/pdv/qualquer/cancel", "POST"], ["/pdv/qualquer/close", "POST"], ["/pdv/qualquer/reopen", "POST"],
      ["/pdv/qualquer/restore", "POST"], ["/pdv/qualquer/reverse", "POST"], ["/pdv/qualquer", "DELETE"],
      ["/pdv/qualquer", "PATCH"], ["/pdv/qualquer", "HEAD"], ["/PDV//Turno/", "GET"], ["/pdv/turno/abc/cancelar", "POST"],
      ["/pdv/cadastros/configuracao", "GET"], ["/pdv/fiscal/produtos/x", "PUT"], ["/pdv/fiscal/emitente", "PUT"],
      ["/pdv/supervisao/x", "POST"], ["/pdvx", "GET"], ["/outra", "GET"],
    ];
    for (const [caminho, metodo] of casos) {
      expect(regraDaRota(caminho, metodo), `${metodo} ${caminho}`).toEqual(await doErp(caminho, metodo));
    }
  });
});
