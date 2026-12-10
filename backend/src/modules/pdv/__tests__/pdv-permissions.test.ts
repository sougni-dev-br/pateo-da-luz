import type { Request } from "express";
import { describe, expect, test } from "vitest";

import { isMenuId, resolvePermissionContext } from "../../security/menu-permissions.js";

const contexto = (method: string, path: string) => resolvePermissionContext({ method, path, body: {} } as Request);

describe("permissões do PDV", () => {
  test("os cinco módulos estão no catálogo", () => {
    for (const id of ["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal", "pdv-relatorios"]) expect(isMenuId(id)).toBe(true);
  });

  test.each([
    ["GET", "/pdv/estado", "pdv", "view"],
    ["GET", "/pdv/mapa", "pdv", "view"],
    ["GET", "/pdv/catalogo", "pdv", "view"],
    ["GET", "/pdv/supervisores", "pdv", "view"],
    ["POST", "/pdv/comandas", "pdv", "create"],
    ["POST", "/pdv/pedidos/abc/itens", "pdv", "create"],
    ["POST", "/pdv/pedidos/abc/desconto", "pdv", "create"],
    ["POST", "/pdv/pedidos/abc/fechar", "pdv", "create"],
    ["PATCH", "/pdv/itens/abc/observacao", "pdv", "edit"],
    // O operador inicia; o PIN do supervisor é conferido no serviço.
    ["POST", "/pdv/itens/abc/cancelar", "pdv", "create"],
    ["POST", "/pdv/pedidos/abc/cancelar", "pdv", "create"],
    ["POST", "/pdv/pagamentos/abc/estornar", "pdv", "create"],
    ["POST", "/pdv/sessoes", "pdv", "create"],
    ["POST", "/pdv/turno/abrir", "pdv-turno", "create"],
    ["POST", "/pdv/turno/abc/movimentos", "pdv-turno", "create"],
    ["GET", "/pdv/turno/abc/resumo", "pdv-turno", "view"],
    ["POST", "/pdv/turno/abc/encerrar", "pdv-turno", "approve"],
    ["POST", "/pdv/turno/caixas/abc/conferir", "pdv-turno", "approve"],
    ["POST", "/pdv/turno/caixas/abc/entregar", "pdv-turno", "create"],
    ["POST", "/pdv/turno/abc/caixas", "pdv-turno", "create"],
    ["GET", "/pdv/turno/abc/caixas", "pdv-turno", "view"],
    ["GET", "/pdv/senha", "pdv", "view"],
    ["POST", "/pdv/senha", "pdv", "create"],
    ["GET", "/pdv/cadastros/aparelhos", "pdv-cadastros", "view"],
    ["POST", "/pdv/cadastros/aparelhos/abc/revogar", "pdv-cadastros", "create"],
    ["GET", "/pdv/cadastros", "pdv-cadastros", "view"],
    ["POST", "/pdv/cadastros/produtos", "pdv-cadastros", "create"],
    ["PUT", "/pdv/cadastros/produtos/abc", "pdv-cadastros", "edit"],
    ["PUT", "/pdv/cadastros/configuracao", "pdv-cadastros", "admin"],
    ["GET", "/pdv/relatorios/painel", "pdv-relatorios", "view"],
    ["GET", "/pdv/fiscal/cadastros", "pdv-fiscal", "view"],
    ["GET", "/pdv/fiscal/produtos", "pdv-fiscal", "view"],
    ["PUT", "/pdv/fiscal/produtos/abc", "pdv-fiscal", "edit"],
    ["POST", "/pdv/fiscal/produtos/aplicar", "pdv-fiscal", "edit"],
    ["PUT", "/pdv/fiscal/emitente", "pdv-fiscal", "admin"],
    ["POST", "/pdv/fiscal/certificado", "pdv-fiscal", "admin"],
    ["PUT", "/pdv/fiscal/csc", "pdv-fiscal", "admin"],
    ["POST", "/pdv/fiscal/tributos", "pdv-fiscal", "admin"],
    ["POST", "/pdv/fiscal/credenciadoras", "pdv-fiscal", "admin"],
    ["PUT", "/pdv/fiscal/credenciadoras/abc", "pdv-fiscal", "admin"],
    ["POST", "/pdv/fiscal/maquininhas", "pdv-fiscal", "admin"],
    ["PUT", "/pdv/fiscal/maquininhas/abc", "pdv-fiscal", "admin"],
  ])("%s %s pede %s: %s", async (method, path, menuId, action) => {
    await expect(contexto(method, path)).resolves.toMatchObject({ menuId, action });
  });

  // O Express roteia sem diferenciar caixa e aceita barra no fim ou duplicada.
  test.each([
    ["GET", "/PDV/Estado", "pdv"],
    ["POST", "//pdv//turno//abrir", "pdv-turno"],
    ["PUT", "/pdv/CADASTROS/configuracao/", "pdv-cadastros"],
    ["PUT", "/PDV/Fiscal/Certificado/", "pdv-fiscal"],
  ])("variação %s %s não fica aberta", async (method, path, menuId) => {
    await expect(contexto(method, path)).resolves.toMatchObject({ menuId });
  });

  test("prefixo parecido não cai no PDV", async () => {
    await expect(contexto("GET", "/pdvx")).resolves.not.toMatchObject({ menuId: "pdv" });
  });
});
