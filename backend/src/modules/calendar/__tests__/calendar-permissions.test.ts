import type { Request } from "express";
import { describe, expect, test } from "vitest";

import { isMenuId, menuCatalog, resolvePermissionContext } from "../../security/menu-permissions.js";

const contexto = (method: string, path: string) => resolvePermissionContext({ method, path, body: {} } as Request);

describe("permissões do Calendário", () => {
  test("os três módulos estão no catálogo", () => {
    for (const id of ["calendar", "calendar-values", "calendar-board"]) expect(isMenuId(id)).toBe(true);
    expect(menuCatalog.filter((m) => m.group === "Visao geral").map((m) => m.id)).toContain("calendar");
  });

  test.each([
    ["GET", "/calendario", "calendar", "view"],
    ["GET", "/calendario/dia/2026-12-24", "calendar", "view"],
    ["GET", "/calendario/opcoes", "calendar", "view"],
    ["GET", "/calendario/anotacoes", "calendar", "view"],
    ["POST", "/calendario/anotacoes", "calendar", "create"],
    // A anotação privada é de quem só vê: o resto é conferido no serviço, pelo registro.
    ["PUT", "/calendario/anotacoes/abc", "calendar", "view"],
    ["DELETE", "/calendario/anotacoes/abc", "calendar", "view"],
    ["POST", "/calendario/anotacoes/abc/conclusao", "calendar", "view"],
    ["GET", "/calendario/grupos", "calendar", "create"],
    ["GET", "/calendario/pessoas", "calendar", "create"],
    ["POST", "/calendario/grupos", "calendar", "admin"],
    ["PUT", "/calendario/grupos/abc", "calendar", "admin"],
    ["PUT", "/CALENDARIO//Grupos/abc/", "calendar", "admin"],
    ["GET", "/calendario/categorias", "calendar", "view"],
    ["POST", "/calendario/categorias", "calendar", "admin"],
    ["PUT", "/calendario/categorias/abc", "calendar", "admin"],
    ["GET", "/calendario/datas", "calendar", "view"],
    ["POST", "/calendario/datas", "calendar", "admin"],
    ["PUT", "/calendario/datas/abc", "calendar", "admin"],
    ["GET", "/calendario/lousa", "calendar-board", "view"],
    ["GET", "/calendario/lousa/acessos", "calendar-board", "admin"],
    ["POST", "/calendario/lousa/acessos", "calendar-board", "admin"],
    ["POST", "/calendario/lousa/acessos/abc/revogar", "calendar-board", "admin"],
  ])("%s %s pede %s: %s", async (method, path, menuId, action) => {
    await expect(contexto(method, path)).resolves.toMatchObject({ menuId, action });
  });

  test("criar anotação só minha pede apenas ver", async () => {
    const pedido = { method: "POST", path: "/calendario/anotacoes", body: { visibility: "PRIVADA" } } as Request;
    await expect(resolvePermissionContext(pedido)).resolves.toMatchObject({ menuId: "calendar", action: "view" });
  });

  // O Express roteia sem diferenciar caixa e aceita barra no fim ou duplicada.
  test.each(["/CALENDARIO", "/Calendario/Anotacoes/", "//calendario//anotacoes"])("variação %s não fica aberta", async (path) => {
    await expect(contexto("GET", path)).resolves.toMatchObject({ menuId: "calendar" });
  });
});
