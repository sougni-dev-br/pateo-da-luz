import { describe, expect, test } from "vitest";

import { combinarPermissoes, normalizePermission, resolvePermissionContext, type ModulePermissionMap } from "../../security/menu-permissions.js";
import { comunicadoSchema } from "../avisos.schema.js";
import { compararAcesso } from "../diferenca-acesso.js";
import { avisoDeTrocaDePerfil, avisosDeMudancaDeAcesso } from "../textos.js";

const acesso = (ajustes: Record<string, Record<string, boolean>> = {}) => combinarPermissoes(
  "VISUALIZACAO",
  {},
  Object.fromEntries(Object.entries(ajustes).map(([id, p]) => [id, normalizePermission(p)])) as Partial<ModulePermissionMap>
);

describe("diferença de acesso", () => {
  test("sem mudança não gera aviso", () => {
    const igual = acesso({ purchases: { view: true } });
    expect(avisosDeMudancaDeAcesso(compararAcesso(igual, igual))).toEqual([]);
  });

  test("módulo que passa a ser visto é liberação crítica, com link", () => {
    const [aviso, ...resto] = avisosDeMudancaDeAcesso(compararAcesso(acesso(), acesso({ purchases: { view: true, edit: true } })));
    expect(resto).toEqual([]);
    expect(aviso).toMatchObject({ type: "MODULE_RELEASED", priority: "CRITICAL", link: "/modulo/purchases", moduleKey: "purchases" });
    expect(aviso.body).toContain("Compras");
  });

  test("ação nova em módulo já visto é concessão em destaque", () => {
    const [aviso] = avisosDeMudancaDeAcesso(compararAcesso(acesso({ purchases: { view: true } }), acesso({ purchases: { view: true, edit: true } })));
    expect(aviso).toMatchObject({ type: "PERMISSION_GRANTED", priority: "HIGHLIGHT" });
    expect(aviso.body).toContain("Compras (editar)");
  });

  test("revogação é normal e não leva a tela nenhuma", () => {
    const [aviso] = avisosDeMudancaDeAcesso(compararAcesso(acesso({ purchases: { view: true } }), acesso()));
    expect(aviso).toMatchObject({ type: "PERMISSION_REVOKED", priority: "NORMAL", link: null, moduleKey: null });
  });

  test("permissão sem tela não vira módulo novo nem ganha link", () => {
    const [aviso] = avisosDeMudancaDeAcesso(compararAcesso(acesso(), acesso({ "calendar-values": { view: true } })));
    expect(aviso).toMatchObject({ type: "PERMISSION_GRANTED", link: null, moduleKey: null });
  });

  test("lista longa de módulos é resumida", () => {
    const todos = combinarPermissoes("ADMIN", {}, {});
    const [aviso] = avisosDeMudancaDeAcesso(compararAcesso(acesso(), todos));
    expect(aviso.body).toMatch(/e mais \d+\./);
  });

  test("virar administrador não lista módulo por módulo", () => {
    const aviso = avisoDeTrocaDePerfil("ADMIN", compararAcesso(acesso(), combinarPermissoes("ADMIN", {}, {})));
    expect(aviso).toMatchObject({ type: "PROFILE_CHANGED", link: null });
    expect(aviso.body).toContain("todos os módulos");
  });
});

describe("troca de perfil", () => {
  test("conta as ações ganhas e perdidas em módulos já vistos", () => {
    const antes = acesso({ purchases: { view: true, edit: true }, inventory: { view: true } });
    const depois = acesso({ purchases: { view: true }, inventory: { view: true, create: true } });
    const aviso = avisoDeTrocaDePerfil("ESTOQUISTA", compararAcesso(antes, depois));
    expect(aviso.body).toContain("Compras (editar)");
    expect(aviso.body).toMatch(/Ações novas: .*\(criar\)/);
  });
});

describe("portão de acesso", () => {
  const contexto = (method: string, path: string) => resolvePermissionContext({ method, path, query: {} } as never);

  test("comunicados pedem o módulo; o restante é de cada usuário", async () => {
    expect(await contexto("POST", "/avisos/comunicados")).toMatchObject({ menuId: "announcements", action: "create" });
    expect(await contexto("GET", "/AVISOS/Comunicados/")).toMatchObject({ menuId: "announcements", action: "view" });
    expect(await contexto("GET", "/avisos/comunicados/destinatarios")).toMatchObject({ menuId: "announcements", action: "create" });
    expect(await contexto("GET", "/avisos/unread-count")).toBeNull();
  });
});

describe("link de comunicado", () => {
  const base = { title: "Título", body: "Texto", priority: "NORMAL", destino: { tipo: "todos" } };

  test.each(["//outro.site", "/..//outro.site", "/.//outro.site", "/%2e%2E//outro.site", "/\\outro.site", "https://outro.site", "javascript:alert(1)", "compras", "/a b"])("recusa %s", (link) => {
    expect(comunicadoSchema.safeParse({ ...base, link }).success).toBe(false);
  });

  test.each(["/compras", "/financeiro/contas-a-pagar?aba=1", "", null, undefined])("aceita %s", (link) => {
    expect(comunicadoSchema.safeParse({ ...base, link }).success).toBe(true);
  });
});
