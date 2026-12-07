import { describe, expect, test } from "vitest";

import { aniversario, corpoDaBusca, enderecoDeClientes, lerFiltros } from "../filtros";
import { dadosParaEnvio, oQueFalta, valoresDoCliente, VALORES_VAZIOS } from "../formulario";
import { completo } from "./fixtures";

const ler = (busca: string, estado: unknown = null) => lerFiltros(new URLSearchParams(busca), estado);

describe("filtros", () => {
  test("nome, telefone e tag ficam no histórico do navegador, nunca no endereço", () => {
    const { params, state } = enderecoDeClientes({ ...ler(""), q: "11 90000-0001", tag: "vip", origem: "o1", pagina: 2 });
    expect(params.toString()).toBe("origem=o1&pagina=2");
    expect(state).toEqual({ q: "11 90000-0001", tag: "vip" });
    expect(ler(params.toString(), state)).toMatchObject({ q: "11 90000-0001", tag: "vip", origem: "o1", pagina: 2 });
  });

  test("endereço digitado à mão com valor estranho é ignorado", () => {
    expect(ler("mes=13&aceite=talvez&inativo=-1&faltas=x&pagina=0")).toMatchObject({ mes: "", aceite: "", inativo: "", faltas: "", pagina: 1 });
    expect(ler("", { q: 5, tag: {} })).toMatchObject({ q: "", tag: "" });
  });

  test("o pedido leva só o que foi escolhido", () => {
    expect(corpoDaBusca(ler(""), true)).toEqual({ page: 1, pageSize: 30 });
    expect(corpoDaBusca(ler("mes=12&aceite=nao&inativo=90&faltas=sim", { q: "  ana  " }), true))
      .toEqual({ q: "ana", birthMonth: 12, consent: false, inactiveDays: 90, withNoShow: true, page: 1, pageSize: 30 });
  });

  test("sem acesso a Reservas, os filtros que revelam visitas não são enviados", () => {
    expect(corpoDaBusca(ler("inativo=90&faltas=sim"), false)).toEqual({ page: 1, pageSize: 30 });
  });

  test("aniversário aparece como dia e mês", () => {
    expect(aniversario(9, 12)).toBe("09/12");
    expect(aniversario(9, 12, 1990)).toBe("09/12/1990");
    expect(aniversario(null, null)).toBe("");
  });
});

describe("formulário", () => {
  const valido = { ...VALORES_VAZIOS, nome: "Cliente Teste", telefone: "(11) 90000-0001" };

  test("a ficha vira campos e volta com todas as chaves", () => {
    const dados = dadosParaEnvio(valoresDoCliente(completo()));
    expect(dados).toEqual({
      name: "Cliente Teste", phone: "(11) 90000-0001", isWhatsapp: true, secondaryPhone: null, email: "contato@exemplo.com",
      birthDay: 9, birthMonth: 12, birthYear: null, city: "Cidade Exemplo", neighborhood: null, sourceId: "o1", tags: ["vip"],
      companyName: null, notes: "Prefere a varanda",
    });
  });

  test("tags separadas por vírgula, sem vazias nem repetidas", () => {
    expect(dadosParaEnvio({ ...valido, tags: " VIP, vegano,, vip " }).tags).toEqual(["vip", "vegano"]);
  });

  test.each([
    [{ nome: " " }, /nome/i],
    [{ telefone: "123" }, /telefone/i],
    [{ telefone2: "123" }, /segundo telefone/i],
    [{ dia: "9" }, /dia e o mês/i],
    [{ ano: "1990" }, /dia e o mês/i],
    [{ dia: "31", mes: "4" }, /não existe/i],
    [{ dia: "1", mes: "1", ano: "1800" }, /ano/i],
    [{ tags: "x".repeat(41) }, /tag/i],
    [{ tags: Array.from({ length: 21 }, (_, i) => `t${i}`).join(",") }, /20 tags/i],
  ])("recusa %j", (parte, esperado) => {
    expect(oQueFalta({ ...valido, ...parte }, 2026)).toMatch(esperado);
  });

  test("29/02 sem ano é válido", () => {
    expect(oQueFalta({ ...valido, dia: "29", mes: "2" }, 2026)).toBeNull();
  });
});
