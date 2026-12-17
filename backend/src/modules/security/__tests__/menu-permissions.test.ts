import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { menuDoFavorito, permissaoQueLibera, resolvePermissionContext } from "../menu-permissions.js";

const ctx = (method: string, path: string) =>
  resolvePermissionContext({ method, path, body: {}, query: {} } as unknown as Request);

// Falha de 29/09/2026: caixa diferente ou barra no fim caíam em "rota não
// catalogada" e passavam sem checar permissão.
describe("resolvePermissionContext — caminho normalizado", () => {
  it("maiúsculas não escapam do catálogo", async () => {
    expect(await ctx("GET", "/EMPLOYEES")).toEqual({ menuId: "employees", action: "view" });
    expect(await ctx("GET", "/Payroll/settings")).toEqual({ menuId: "payroll", action: "view" });
    expect(await ctx("DELETE", "/EMPLOYEES/abc")).toEqual({ menuId: "employees", action: "delete" });
  });

  it("barra no fim não escapa", async () => {
    expect(await ctx("GET", "/payroll/")).toEqual({ menuId: "payroll", action: "view" });
    expect(await ctx("PATCH", "/purchases/payables/abc/reverse/")).toEqual({ menuId: "payables", action: "delete" });
  });

  it("organizar produtos em lote e desfazer pedem editar, não criar", async () => {
    expect(await ctx("POST", "/products/bulk-update")).toEqual({ menuId: "products", action: "edit" });
    expect(await ctx("POST", "/products/bulk-update/abc/desfazer")).toEqual({ menuId: "products", action: "edit" });
    expect(await ctx("POST", "/products")).toEqual({ menuId: "products", action: "create" });
  });

  it("rascunho de requisição pede criar; editar fica só para a requisição registrada", async () => {
    expect(await ctx("POST", "/inventory/requisitions/drafts")).toEqual({ menuId: "requisitions", action: "create" });
    expect(await ctx("PUT", "/inventory/requisitions/drafts/abc")).toEqual({ menuId: "requisitions", action: "create" });
    expect(await ctx("DELETE", "/inventory/requisitions/drafts/abc")).toEqual({ menuId: "requisitions", action: "create" });
    expect(await ctx("GET", "/inventory/requisitions/drafts")).toEqual({ menuId: "requisitions", action: "view" });
    expect(await ctx("PUT", "/inventory/requisitions/abc")).toEqual({ menuId: "requisitions", action: "edit" });
  });

  it("caminho normal continua igual", async () => {
    expect(await ctx("GET", "/employees")).toEqual({ menuId: "employees", action: "view" });
    expect(await ctx("POST", "/employees")).toEqual({ menuId: "employees", action: "create" });
  });

  it("RH → Rescisões fica sob a Folha (o módulo que lança a rescisão)", async () => {
    expect(await ctx("GET", "/payroll/rescisoes")).toEqual({ menuId: "payroll", action: "view" });
    expect(await ctx("GET", "/payroll/rescisoes/abc")).toEqual({ menuId: "payroll", action: "view" });
  });

  it("barras duplicadas não escapam do catálogo", async () => {
    expect(await ctx("POST", "//integrations//delivery/keeta/import/confirm")).toEqual({ menuId: "delivery-keeta", action: "approve" });
    expect(await ctx("GET", "//monthly///revenue/coverage")).toEqual({ menuId: "revenue", action: "view" });
  });

  it("importação da Keeta e cobertura do faturamento têm dono no catálogo", async () => {
    expect(await ctx("POST", "/INTEGRATIONS/Delivery/Keeta/import/confirm/")).toEqual({ menuId: "delivery-keeta", action: "approve" });
    expect(await ctx("POST", "/integrations/delivery/keeta/import/preview")).toEqual({ menuId: "delivery-keeta", action: "create" });
    expect(await ctx("GET", "/monthly/REVENUE/coverage")).toEqual({ menuId: "revenue", action: "view" });
  });

  it("agente da Keeta: o status é do módulo; sync e heartbeat ficam só com o token da máquina", async () => {
    expect(await ctx("GET", "/integrations/keeta-agente/status")).toEqual({ menuId: "delivery-keeta", action: "view" });
    expect(await ctx("GET", "/INTEGRATIONS/Keeta-Agente/status/")).toEqual({ menuId: "delivery-keeta", action: "view" });
    // Sem contexto = o portão por sessão não se aplica; quem protege é o token no próprio roteador.
    expect(await ctx("POST", "/integrations/keeta-agente/sync")).toBeNull();
    expect(await ctx("POST", "/integrations/keeta-agente/heartbeat")).toBeNull();
  });

  it("rota fora do catálogo continua sem contexto", async () => {
    expect(await ctx("GET", "/auth/me")).toBeNull();
  });
});

describe("resolvePermissionContext — extras", () => {
  it("lançar diária é criar; editar é editar; excluir é excluir", async () => {
    expect(await ctx("POST", "/extras/shifts")).toEqual({ menuId: "extras", action: "create" });
    expect(await ctx("PUT", "/extras/shifts/abc")).toEqual({ menuId: "extras", action: "edit" });
    expect(await ctx("DELETE", "/extras/shifts/abc")).toEqual({ menuId: "extras", action: "delete" });
  });

  it("mudar o valor da diária exige administrar", async () => {
    expect(await ctx("PUT", "/extras/settings")).toEqual({ menuId: "extras", action: "admin" });
    expect(await ctx("GET", "/extras/settings")).toEqual({ menuId: "extras", action: "view" });
    expect(await ctx("PUT", "/EXTRAS/Settings/")).toEqual({ menuId: "extras", action: "admin" });
  });

  it("painel e frequência são leitura do próprio módulo", async () => {
    expect(await ctx("GET", "/extras/painel")).toEqual({ menuId: "extras", action: "view" });
    expect(await ctx("GET", "/EXTRAS/Painel/")).toEqual({ menuId: "extras", action: "view" });
    expect(await ctx("GET", "/extras/habitualidade/")).toEqual({ menuId: "extras", action: "view" });
  });

  it("gerar pagamento é aprovar (também com barra no fim); cancelar é excluir", async () => {
    expect(await ctx("POST", "/extras/payments")).toEqual({ menuId: "extras", action: "approve" });
    expect(await ctx("POST", "/extras/payments/")).toEqual({ menuId: "extras", action: "approve" });
    expect(await ctx("POST", "/extras/payments/abc/cancel")).toEqual({ menuId: "extras", action: "delete" });
  });

  it("baixa e estorno pedem a permissão do Contas a Pagar", async () => {
    expect(await ctx("PATCH", "/extras/payments/abc/pay")).toEqual({ menuId: "payables", action: "edit" });
    expect(await ctx("PATCH", "/EXTRAS/payments/abc/reverse")).toEqual({ menuId: "payables", action: "delete" });
  });

  it("baixa de folha, lote da folha e imposto pede o Contas a Pagar; estorno segue no menu de origem", async () => {
    expect(await ctx("PATCH", "/payroll/abc/pay")).toEqual({ menuId: "payables", action: "edit" });
    expect(await ctx("PATCH", "/payroll/folha-lotes/abc/pay")).toEqual({ menuId: "payables", action: "edit" });
    expect(await ctx("PATCH", "/tax-payments/abc/pay")).toEqual({ menuId: "payables", action: "edit" });
    // Baixa de fatura de cartao: vale a permissao de quem paga, nao a de quem so edita cartoes.
    expect(await ctx("PATCH", "/cards/statements/abc/pay")).toEqual({ menuId: "payables", action: "edit" });
    expect(await ctx("PATCH", "/payroll/abc/reverse")).toEqual({ menuId: "payroll", action: "delete" });
    expect(await ctx("PATCH", "/tax-payments/abc/reverse")).toEqual({ menuId: "tax-payments", action: "delete" });
    expect(await ctx("PATCH", "/payroll/abc")).toEqual({ menuId: "payroll", action: "edit" });
  });
});

describe("menuDoFavorito — itens do menu que herdam permissão", () => {
  it("módulo do catálogo é ele mesmo", () => {
    expect(menuDoFavorito("payroll")).toBe("payroll");
  });
  it("Rescisões e Retorno do RH herdam a Folha e a Gorjeta", () => {
    expect(menuDoFavorito("rescisoes")).toBe("payroll");
    expect(menuDoFavorito("rh-retorno")).toBe("payroll-tips");
    expect(menuDoFavorito("payroll-vt")).toBe("payroll");
    expect(menuDoFavorito("payroll-adiantamento")).toBe("payroll");
  });
  it("chave inventada não vale", () => {
    expect(menuDoFavorito("qualquer")).toBeNull();
  });
});

describe("resolvePermissionContext — desperdício", () => {
  // Prefixo de topo sem mapeamento ficaria público (requireMenuAccess deixa passar o que não resolve).
  it("toda rota de /waste cai no módulo inventory-waste", async () => {
    expect(await ctx("GET", "/waste")).toEqual({ menuId: "inventory-waste", action: "view" });
    expect(await ctx("GET", "/WASTE/summary/")).toEqual({ menuId: "inventory-waste", action: "view" });
    expect(await ctx("GET", "/waste/dishes")).toEqual({ menuId: "inventory-waste", action: "view" });
    expect(await ctx("POST", "/waste")).toEqual({ menuId: "inventory-waste", action: "create" });
  });

  it("foto: enviar é criar, ver é ver, apagar é excluir", async () => {
    expect(await ctx("POST", "/waste/abc/photo")).toEqual({ menuId: "inventory-waste", action: "create" });
    expect(await ctx("GET", "/waste/abc/photo")).toEqual({ menuId: "inventory-waste", action: "view" });
    expect(await ctx("DELETE", "/waste/abc/photo")).toEqual({ menuId: "inventory-waste", action: "delete" });
  });

  it("cancelar pede excluir", async () => {
    expect(await ctx("POST", "/waste/abc/cancel")).toEqual({ menuId: "inventory-waste", action: "delete" });
  });

  it("o limite do aviso exige administrar, inclusive para ler", async () => {
    expect(await ctx("GET", "/waste/settings")).toEqual({ menuId: "inventory-waste", action: "admin" });
    expect(await ctx("PUT", "/waste/settings")).toEqual({ menuId: "inventory-waste", action: "admin" });
    expect(await ctx("PUT", "/WASTE/Settings/")).toEqual({ menuId: "inventory-waste", action: "admin" });
  });
});

describe("resolvePermissionContext — Análise do Salão", () => {
  // Um prefixo novo sem mapeamento ficaria público (requireMenuAccess deixa passar o que não resolve).
  const LEITURAS = [
    "/integrations/agile/analise/resumo", "/integrations/agile/analise/demanda", "/integrations/agile/analise/cardapio", "/integrations/agile/analise/perdas",
    "/integrations/agile/analise/margem", "/integrations/agile/analise/margem-bebidas", "/integrations/agile/analise/margem-buffet", "/integrations/agile/analise/metas", "/integrations/agile/analise/vendas-por-pessoa",
    "/integrations/agile/analise/cancelamentos", "/integrations/agile/analise/itens-cancelados", "/integrations/agile/analise/descontos"
  ];
  const GRAVACOES = ["/integrations/agile/analise/metas", "/integrations/agile/analise/margem/vinculo", "/integrations/agile/analise/margem-bebidas/vinculo", "/integrations/agile/analise/margem-buffet/custo"];

  it.each(LEITURAS)("GET %s exige ver a análise do salão", async (caminho) => {
    expect(await ctx("GET", caminho)).toEqual({ menuId: "analise-salao", action: "view" });
  });

  it.each(GRAVACOES)("PUT %s exige EDITAR (ver não basta)", async (caminho) => {
    expect(await ctx("PUT", caminho)).toEqual({ menuId: "analise-salao", action: "edit" });
  });

  it("maiúsculas, barra no fim e barras duplas já normalizadas não escapam", async () => {
    expect(await ctx("GET", "/INTEGRATIONS/AGILE/ANALISE/Margem-Bebidas/")).toEqual({ menuId: "analise-salao", action: "view" });
    expect(await ctx("PUT", "/Integrations/Agile/Analise/Metas/")).toEqual({ menuId: "analise-salao", action: "edit" });
  });

  it("a conciliação do Salão exige ver o Salão (Agile PDV), não fica pública", async () => {
    expect(await ctx("GET", "/integrations/agile/conciliacao")).toEqual({ menuId: "faturamento-salao", action: "view" });
    expect(await ctx("GET", "/Integrations/Agile/Conciliacao/")).toEqual({ menuId: "faturamento-salao", action: "view" });
  });

  it("o sync e o heartbeat do agente ficam fora do portão (têm token próprio), sem virar a análise", async () => {
    expect(await ctx("POST", "/integrations/agile/sync")).toBeNull();
    expect(await ctx("POST", "/integrations/agile/heartbeat")).toBeNull();
  });
});

// Metas de CMV têm módulo próprio (cmv-metas), separado do CMV Real; a ação segue o método —
// gravar pede "create", remover pede "delete".
describe("resolvePermissionContext — metas de CMV", () => {
  it("leitura, gravação e remoção caem no módulo Metas de CMV", async () => {
    expect(await ctx("GET", "/monthly/cmv-real/metas/painel")).toEqual({ menuId: "cmv-metas", action: "view" });
    expect(await ctx("POST", "/monthly/cmv-real/metas")).toEqual({ menuId: "cmv-metas", action: "create" });
    expect(await ctx("DELETE", "/monthly/cmv-real/metas/abc")).toEqual({ menuId: "cmv-metas", action: "delete" });
  });

  it("o CMV Real continua no módulo dele", async () => {
    expect((await ctx("GET", "/monthly/cmv-real"))?.menuId).toBe("cmv-real");
  });

  it("o item do menu lateral vale como favorito de Metas de CMV", () => {
    expect(menuDoFavorito("cmv-metas")).toBe("cmv-metas");
  });
});

// Falha de 27/11/2026: quem lança compra sem acesso às telas de cadastro via a compra
// sem formas de pagamento e sem unidades. A LISTA (só o GET da raiz) também fica
// liberada para quem vê Compras; criar, editar e as sub-rotas seguem só no cadastro.
describe("listas de apoio da compra", () => {
  it("o GET da lista também aceita quem vê Compras", async () => {
    for (const path of ["/payment-methods", "/master-data/small-expense-types", "/cards"]) {
      const contexto = await ctx("GET", path);
      expect(contexto?.action).toBe("view");
      expect(contexto?.leituraTambemPor).toEqual(["purchases"]);
    }
  });

  // A Requisição escolhe a unidade na linha e filtra por setor: o "ver" dela também libera as duas listas.
  it("unidades e setores também aceitam quem vê Requisições", async () => {
    expect((await ctx("GET", "/master-data/units"))?.leituraTambemPor).toEqual(["purchases", "requisitions"]);
    expect((await ctx("GET", "/MASTER-DATA/Units/"))?.leituraTambemPor).toEqual(["purchases", "requisitions"]);
    expect((await ctx("GET", "/master-data/sectors"))?.leituraTambemPor).toEqual(["requisitions"]);
    expect(await ctx("POST", "/master-data/sectors")).toEqual({ menuId: "master-data", action: "create" });
    expect(await ctx("GET", "/master-data/sectors/abc")).toEqual({ menuId: "master-data", action: "view" });
  });

  it("gravar e sub-rotas continuam só no módulo do cadastro", async () => {
    expect(await ctx("POST", "/payment-methods")).toEqual({ menuId: "payment-methods", action: "create" });
    expect(await ctx("PUT", "/master-data/units/abc")).toEqual({ menuId: "master-data", action: "edit" });
    expect(await ctx("GET", "/cards/abc/statements")).toEqual({ menuId: "cards", action: "view" });
  });
});

describe("permissaoQueLibera", () => {
  const nada = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
  const ver = { ...nada, view: true };

  it("usa o módulo do cadastro quando ele já libera", () => {
    const liberou = permissaoQueLibera({ "payment-methods": ver, purchases: ver } as never, { menuId: "payment-methods", action: "view", leituraTambemPor: ["purchases"] });
    expect(liberou).toEqual({ menuId: "payment-methods", permission: ver });
  });

  it("cai para Compras na leitura da lista", () => {
    const liberou = permissaoQueLibera({ "payment-methods": nada, purchases: ver } as never, { menuId: "payment-methods", action: "view", leituraTambemPor: ["purchases"] });
    expect(liberou).toEqual({ menuId: "purchases", permission: ver });
  });

  it("sem nenhum dos dois, nega", () => {
    expect(permissaoQueLibera({ "payment-methods": nada, purchases: nada } as never, { menuId: "payment-methods", action: "view", leituraTambemPor: ["purchases"] })).toBeNull();
    expect(permissaoQueLibera({ "payment-methods": nada, purchases: ver } as never, { menuId: "payment-methods", action: "create" })).toBeNull();
  });
});

describe("resolvePermissionContext — ocorrências de funcionários", () => {
  it("usa o módulo próprio, não o da Folha", async () => {
    expect(await ctx("GET", "/payroll/ocorrencias")).toEqual({ menuId: "employee-occurrences", action: "view" });
    expect(await ctx("POST", "/payroll/ocorrencias")).toEqual({ menuId: "employee-occurrences", action: "create" });
    expect(await ctx("PUT", "/payroll/ocorrencias/abc")).toEqual({ menuId: "employee-occurrences", action: "edit" });
  });

  it("cancelar pede excluir", async () => {
    expect(await ctx("DELETE", "/payroll/ocorrencias/abc")).toEqual({ menuId: "employee-occurrences", action: "delete" });
  });

  it("criar e editar tipos pede administrar", async () => {
    expect(await ctx("POST", "/payroll/ocorrencias/tipos")).toEqual({ menuId: "employee-occurrences", action: "admin" });
    expect(await ctx("PUT", "/payroll/OCORRENCIAS/tipos/abc")).toEqual({ menuId: "employee-occurrences", action: "admin" });
  });
});

// Rotinas do menu lateral que herdam a permissão de outro módulo (permissionId no App.tsx).
// Se faltar aqui, o favorito é recusado e a rotina some da conta de quem a libera.
describe("rotinas herdadas do menu lateral", () => {
  it.each([
    ["payroll-ponto", "payroll"],
    ["payroll-quinzena", "payroll"],
    ["payroll-13o", "payroll"],
  ])("%s vale como favorito de %s", (chave, modulo) => {
    expect(menuDoFavorito(chave)).toBe(modulo);
  });
});

// Rotinas que ganharam liga/desliga próprio na aba Permissões (antes herdavam outro módulo).
describe("rotinas com módulo próprio", () => {
  it.each([
    ["/dishes/insumos/radar", "radar-insumos"],
    ["/dishes/insumos/simulacao", "radar-insumos"],
    ["/dishes", "dishes"],
    ["/inventory/requisitions/conversions", "inventory-conversions"],
    ["/inventory/requisitions", "requisitions"],
    ["/payroll/ferias", "ferias"],
    ["/payroll/ferias/combinado/x", "ferias"],
    ["/payroll/brindes", "brindes"],
    ["/PAYROLL/Brindes/", "brindes"],
    ["/payroll/ponto/2026-12", "payroll"],
  ])("%s cai em %s", async (caminho, modulo) => {
    expect((await ctx("GET", caminho))?.menuId).toBe(modulo);
  });

  it.each(["radar-insumos", "inventory-conversions", "ferias", "brindes", "cmv-metas"])("%s é módulo do catálogo", (id) => {
    expect(menuDoFavorito(id)).toBe(id);
  });
});
