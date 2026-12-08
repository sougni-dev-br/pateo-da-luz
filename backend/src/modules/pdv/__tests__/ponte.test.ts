// A ponte com o ERP (A1, PRs (b) e (d)): a troca de ponte vale para o PDV inteiro, a ponte vazia responde "não há ERP",
// o desligamento no ERP chega pela ponte e a ordem do catálogo, agora feita no PDV, é a mesma do ORDER BY que lia a categoria do ERP.
import { afterEach, describe, expect, it } from "vitest";

import { ordenarPorCategoria } from "../catalogo.service.js";
import { ponte, usarPonte, type PonteErp } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { SEM_ERP, ponteVazia } from "../erp/ponte-vazia.js";
import { ativoEfetivo } from "../pessoas.service.js";

afterEach(() => usarPonte());

describe("escolha da ponte", () => {
  it("dentro do ERP, a ponte padrão é a do ERP", () => {
    expect(ponte()).toBe(ponteErp);
    expect(ponte().temErp).toBe(true);
  });

  it("usarPonte troca para todos e, sem argumento, volta à do ERP", () => {
    usarPonte(ponteVazia);
    expect(ponte()).toBe(ponteVazia);
    usarPonte();
    expect(ponte()).toBe(ponteErp);
  });

  it("o ativo da pessoa ligada a uma conta do ERP pergunta à ponte em uso (D-A1-5)", async () => {
    const perguntas: string[] = [];
    const resposta = new Map<string, boolean | null>([["conta-ativa", true], ["conta-desligada", false]]);
    usarPonte({ ...ponteVazia, temErp: true, usuarioAtivo: async (id) => { perguntas.push(id); return resposta.get(id) ?? false; } });
    expect(await ativoEfetivo({ ativo: true, usuarioErpId: null })).toBe(true);
    expect(await ativoEfetivo({ ativo: false, usuarioErpId: "conta-ativa" })).toBe(false);
    expect(await ativoEfetivo({ ativo: true, usuarioErpId: "conta-ativa" })).toBe(true);
    expect(await ativoEfetivo({ ativo: true, usuarioErpId: "conta-desligada" })).toBe(false);
    // Sem vínculo, ou já desligada no PDV, nem pergunta ao ERP.
    expect(perguntas).toEqual(["conta-ativa", "conta-desligada"]);
  });

  it("sem ERP vale só o ativo da pessoa", async () => {
    usarPonte(ponteVazia);
    expect(await ativoEfetivo({ ativo: true, usuarioErpId: "conta-qualquer" })).toBe(true);
    expect(await ativoEfetivo({ ativo: false, usuarioErpId: "conta-qualquer" })).toBe(false);
  });
});

describe("ponte vazia (PDV sem ERP)", () => {
  it("não tem conta, pessoa, permissão nem categoria do ERP", async () => {
    expect(ponteVazia.temErp).toBe(false);
    expect(await ponteVazia.contaDaSessao({ headers: { authorization: "Bearer qualquer" } })).toBeNull();
    expect(await ponteVazia.usuario("x")).toBeNull();
    expect(await ponteVazia.usuarios(["x"])).toEqual([]);
    expect(await ponteVazia.usuariosAtivos()).toEqual([]);
    expect(await ponteVazia.usuarioAtivo("x")).toBeNull();
    expect(await ponteVazia.permissoesDoErp("x")).toBeNull();
    expect(await ponteVazia.categoriasAtivas()).toEqual([]);
    expect(await ponteVazia.categoriaExiste("x")).toBe(false);
  });

  it("ficha técnica e insumo são só vínculo em texto: não há o que conferir", async () => {
    expect(await ponteVazia.pratoExiste("x")).toBe(true);
    expect(await ponteVazia.produtoExiste("x")).toBe(true);
  });

  it("auditoria, aviso e WhatsApp não saem do servidor", async () => {
    await expect(ponteVazia.auditarNoErp({ action: "PDV_TESTE", entity: "Teste" })).resolves.toBeUndefined();
    expect(await ponteVazia.contarAuditoriaNoErp("PDV_TESTE", { gte: new Date(0), lte: new Date() })).toBe(0);
    expect(await ponteVazia.avisoJaEnviado("chave")).toBe(false);
    expect(await ponteVazia.avisar({ usuarioErpId: "x", titulo: "t", texto: "t", link: "/pdv", modulo: "pdv-turno", chave: "c" })).toBe(false);
    expect(await ponteVazia.enviarWhatsApp("5500000000000", "oi")).toEqual({ ok: false, erro: SEM_ERP });
  });
});

describe("ordem do catálogo por categoria", () => {
  // Produtos já em ordem de nome, como o banco devolve; categorias em ordem de nome.
  const produtos = [
    { id: "p1", nome: "Água", categoriaId: "bebidas" },
    { id: "p2", nome: "Bolo", categoriaId: "doces-salao" },
    { id: "p3", nome: "Café", categoriaId: "bebidas" },
    { id: "p4", nome: "Pudim", categoriaId: "doces-delivery" },
    { id: "p5", nome: "Sorvete", categoriaId: "doces-salao" },
    { id: "p6", nome: "Torta", categoriaId: "removida" },
  ];
  const categorias = [
    { id: "bebidas", nome: "Bebidas" },
    { id: "doces-delivery", nome: "Sobremesas" },
    { id: "doces-salao", nome: "Sobremesas" },
  ];

  it("agrupa por nome da categoria e mantém a ordem de nome dentro dela", () => {
    const ordem = ordenarPorCategoria(produtos, categorias);
    expect(ordem.map((p) => p.id)).toEqual(["p1", "p3", "p2", "p4", "p5", "p6"]);
  });

  it("categorias de mesmo nome misturam os produtos por nome, como o ORDER BY do banco", () => {
    const sobremesas = ordenarPorCategoria(produtos, categorias).filter((p) => p.categoria === "Sobremesas");
    expect(sobremesas.map((p) => p.nome)).toEqual(["Bolo", "Pudim", "Sorvete"]);
  });

  it("categoria que o ERP não devolveu vai para o fim, com nome claro", () => {
    const ultimo = ordenarPorCategoria(produtos, categorias).at(-1);
    expect(ultimo).toMatchObject({ id: "p6", categoria: "Sem categoria" });
  });

  it("não altera a lista recebida", () => {
    const copia = produtos.map((p) => ({ ...p }));
    ordenarPorCategoria(produtos, categorias);
    expect(produtos).toEqual(copia);
  });
});
