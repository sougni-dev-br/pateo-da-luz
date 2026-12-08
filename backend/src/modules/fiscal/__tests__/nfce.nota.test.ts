import { describe, expect, test } from "vitest";
import { montarNfce, PedidoFiscalInvalido, TEXTO_HOMOLOGACAO } from "../nfce/montar.js";
import { gerarNfce, XmlForaDoSchema } from "../nfce/nota.js";
import type { PedidoFiscal } from "../nfce/tipos.js";
import { validarNfce } from "../nfce/validar.js";
import { CSC_DE_TESTE, credencialDeTeste, item, pedido } from "./nfce.exemplos.js";

const credencial = credencialDeTeste();

/** Gera e devolve o XML; se o XSD recusar, o teste mostra os erros do schema. */
async function gerar(p: PedidoFiscal) {
  try {
    return await gerarNfce(p, credencial, CSC_DE_TESTE);
  } catch (e) {
    if (e instanceof XmlForaDoSchema) throw new Error(`XSD recusou:\n${e.erros.join("\n")}`);
    throw e;
  }
}

const valor = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
const todos = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((m) => m[1]);

describe("NFC-e: cenários que passam no XSD oficial (PL_010i v1.02)", () => {
  test("conta simples em dinheiro com troco, no Simples", async () => {
    const n = await gerar(pedido({ troco: "10.10" }));
    expect(n.chave).toHaveLength(44);
    expect(n.xml.startsWith('<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe')).toBe(true);
    expect(n.xml).not.toMatch(/>\s+</);
    expect(valor(n.xml, "xProd")).toBe(TEXTO_HOMOLOGACAO);
    expect(valor(n.xml, "tpAmb")).toBe("2");
    expect(valor(n.xml, "dhEmi")).toBe("2026-12-07T15:30:00-03:00");
    expect(valor(n.xml, "CEP")).toBe("01310100");
    expect(valor(n.xml, "CSOSN")).toBe("102");
    expect(valor(n.xml, "vPag")).toBe("50.00");
    expect(valor(n.xml, "vTroco")).toBe("10.10");
    expect(valor(n.xml, "vNF")).toBe("39.90");
    // Ordem: infNFe, infNFeSupl, Signature.
    expect(n.xml.indexOf("</infNFe><infNFeSupl>")).toBeGreaterThan(0);
    expect(n.xml.indexOf("</infNFeSupl><Signature")).toBeGreaterThan(0);
    expect(n.qrCode).toContain(`?p=${n.chave}|2|2|1|`);
  });

  test("desconto e acréscimo rateados nos itens; totais batem com a soma", async () => {
    const itens = [
      item({ codigo: "101", valorBruto: "39.90", desconto: "3.99", outros: "1.00" }),
      item({ codigo: "103", descricao: "Café expresso", valorUnitario: "5.50", quantidade: "2", valorBruto: "11.00", desconto: "1.10", outros: "0.00" }),
    ];
    const n = await gerar(pedido({ itens, pagamentos: [{ forma: "DEBITO", valor: "46.81" }] }));
    expect(todos(n.xml, "vDesc")).toEqual(["3.99", "1.10", "5.09"]);
    expect(todos(n.xml, "vOutro")).toEqual(["1.00", "1.00"]);
    expect(valor(n.xml, "vNF")).toBe("46.81");
    expect(valor(n.xml, "tPag")).toBe("04");
  });

  test("taxa de serviço na nota como outras despesas (D-F2-5 (b))", async () => {
    const n = await gerar(pedido({ itens: [item({ outros: "3.99" })], pagamentos: [{ forma: "PIX", valor: "43.89" }] }));
    expect(valor(n.xml, "vNF")).toBe("43.89");
    expect(valor(n.xml, "tPag")).toBe("20");
  });

  test("taxa de serviço fora da nota (D-F2-5 (a)): pagamento misto fecha com o valor da nota", async () => {
    const n = await gerar(pedido({
      pagamentos: [{ forma: "DINHEIRO", valor: "20" }, { forma: "CREDITO", valor: "23.89", cnpjCredenciadora: "44556677000186", bandeiraCodigo: "02" }],
      taxaServicoForaDaNota: "3.99", troco: "0",
    }));
    expect(todos(n.xml, "vPag")).toEqual(["16.01", "23.89"]);
    expect(n.xml).toContain("<card><tpIntegra>2</tpIntegra><CNPJ>44556677000186</CNPJ><tBand>02</tBand></card>");
    expect(valor(n.xml, "vNF")).toBe("39.90");
  });

  test("item por quilo com modificadores: vUnCom com mais casas e vProd = qCom × vUnCom", async () => {
    const n = await gerar(pedido({
      itens: [item({ codigo: "104", descricao: "Buffet por quilo", unidade: "KG", quantidade: "0.4320", valorUnitario: "89.90", valorBruto: "38.84" }),
        item({ codigo: "105", descricao: "Suco com adicional", quantidade: "3", valorUnitario: "12.3333333333", valorBruto: "37.00", informacaoAdicional: "Adicional de gengibre" })],
      pagamentos: [{ forma: "CREDITO", valor: "75.84" }],
    }));
    expect(todos(n.xml, "qCom")).toEqual(["0.432", "3"]);
    expect(todos(n.xml, "vUnCom")).toEqual(["89.90", "12.3333333333"]);
    expect(valor(n.xml, "infAdProd")).toBe("Adicional de gengibre");
  });

  test("item de valor zero (cortesia) junto com item pago", async () => {
    const n = await gerar(pedido({
      itens: [item(), item({ codigo: "103", descricao: "Café cortesia", valorUnitario: "0", valorBruto: "0" })],
    }));
    expect(todos(n.xml, "vProd")).toEqual(["39.90", "0.00", "39.90"]);
  });

  test("consumidor com CPF e com CNPJ", async () => {
    const comCpf = await gerar(pedido({ consumidor: { cpf: "529.982.247-25" } }));
    expect(comCpf.xml).toContain("<dest><CPF>52998224725</CPF><indIEDest>9</indIEDest></dest>");
    const comCnpj = await gerar(pedido({ consumidor: { cnpj: "99.887.766/0001-05" } }));
    expect(comCnpj.xml).toContain("<dest><CNPJ>99887766000105</CNPJ><indIEDest>9</indIEDest></dest>");
  });

  test("ST no Simples (CSOSN 500) com CEST", async () => {
    const n = await gerar(pedido({ itens: [item({ cfop: "5405", cest: "0300700", icms: { tipo: "SN", csosn: "500" } })] }));
    expect(n.xml).toContain("<ICMSSN500><orig>0</orig><CSOSN>500</CSOSN></ICMSSN500>");
  });

  test("regime normal (CRT 3): ICMS 40, PIS/COFINS não tributados e IBS/CBS com alíquotas de teste", async () => {
    const e = pedido().emitente;
    const n = await gerar(pedido({
      emitente: { ...e, crt: 3 },
      itens: [item({
        icms: { tipo: "NORMAL", cst: "40" }, pis: { tipo: "NT", cst: "07" }, cofins: { tipo: "NT", cst: "07" },
        ibsCbs: { cst: "000", cClassTrib: "000001", aliquotas: { ibsUf: "0.1", ibsMun: "0", cbs: "0.9" } },
      })],
    }));
    expect(n.xml).toContain("<ICMS40><orig>0</orig><CST>40</CST></ICMS40>");
    expect(n.xml).toContain("<PIS><PISNT><CST>07</CST></PISNT></PIS>");
    expect(valor(n.xml, "vIBSUF")).toBe("0.04");
    expect(valor(n.xml, "vCBS")).toBe("0.36");
    expect(n.xml).toContain("<IBSCBSTot><vBCIBSCBS>39.90</vBCIBSCBS>");
  });

  test("ICMS 60 no regime normal com CEST e IBS/CBS sem alíquotas", async () => {
    const e = pedido().emitente;
    const ibsCbs = { cst: "410", cClassTrib: "410999" };
    const n = await gerar(pedido({ emitente: { ...e, crt: 3 }, itens: [item({ cfop: "5405", cest: "0300700", icms: { tipo: "NORMAL", cst: "60" }, pis: null, cofins: null, ibsCbs })] }));
    expect(n.xml).toContain("<ICMS60><orig>0</orig><CST>60</CST></ICMS60>");
    expect(n.xml).toContain("<IBSCBS><CST>410</CST><cClassTrib>410999</cClassTrib></IBSCBS>");
  });

  test("taxa fora da nota paga em dinheiro com troco e a conta no cartão", async () => {
    // Conta 39,90 no crédito + taxa 3,99 com uma nota de R$ 10: dinheiro registrado 3,99, troco 6,01.
    const n = await gerar(pedido({
      pagamentos: [{ forma: "CREDITO", valor: "39.90" }, { forma: "DINHEIRO", valor: "3.99" }],
      troco: "6.01", taxaServicoForaDaNota: "3.99",
    }));
    expect(todos(n.xml, "tPag")).toEqual(["03", "01"]);
    expect(todos(n.xml, "vPag")).toEqual(["39.90", "6.01"]);
    expect(valor(n.xml, "vTroco")).toBe("6.01");
  });

  test("tributos aproximados (Lei 12.741) por item, no total e no texto", async () => {
    const n = await gerar(pedido({
      itens: [item({ tributosAproximados: { federal: "5.43", estadual: "7.18", municipal: "0" } })],
      fonteTributos: { fonte: "IBPT", versao: "26.1.A" },
    }));
    expect(todos(n.xml, "vTotTrib")).toEqual(["12.61", "12.61"]);
    expect(valor(n.xml, "infCpl")).toBe("Tributos aproximados: R$ 5,43 federal, R$ 7,18 estadual, R$ 0,00 municipal (Lei 12.741/2012). Fonte: IBPT 26.1.A.");
  });

  test("contingência offline: tpEmis 9, dhCont, xJust e QR Code com digest", async () => {
    const n = await gerar(pedido({ contingencia: { inicio: new Date("2026-12-07T15:25:00-03:00"), justificativa: "SEFAZ sem resposta no envio da nota" } }));
    expect(valor(n.xml, "tpEmis")).toBe("9");
    expect(n.chave[34]).toBe("9");
    expect(valor(n.xml, "dhCont")).toBe("2026-12-07T15:25:00-03:00");
    expect(n.qrCode).toContain(`|2|2|07|39.90|${Buffer.from(n.digestValue).toString("hex").toUpperCase()}|1|`);
  });

  test("produção: item com a descrição real e QR do endereço de produção", async () => {
    const n = await gerar(pedido({ ambiente: "PRODUCAO" }));
    expect(valor(n.xml, "xProd")).toBe("Prato executivo");
    expect(valor(n.xml, "tpAmb")).toBe("1");
    expect(n.qrCode.startsWith("https://www.nfce.fazenda.sp.gov.br/qrcode?p=")).toBe(true);
  });

  test("responsável técnico e textos com caracteres especiais", async () => {
    const n = await gerar(pedido({
      itens: [item({ descricao: "Filé à parmegiana & fritas <grande> 😋" })],
      ambiente: "PRODUCAO",
      responsavelTecnico: { cnpj: "11.222.333/0001-81", contato: "Equipe Fictícia", email: "contato@exemplo.com.br", telefone: "(11) 4000-0000" },
    }));
    expect(valor(n.xml, "xProd")).toBe("Filé à parmegiana &amp; fritas &lt;grande&gt;");
    expect(n.xml).toContain("<infRespTec><CNPJ>11222333000181</CNPJ><xContato>Equipe Fictícia</xContato>");
  });
});

describe("NFC-e: o motor recusa antes de montar", () => {
  const recusa = (p: PedidoFiscal, motivo: RegExp) => expect(() => montarNfce(p)).toThrow(motivo);

  test("valor do item que não bate com quantidade × preço", () => recusa(pedido({ itens: [item({ valorBruto: "40.00" })] }), /difere de quantidade × preço/));
  test("NCM, CFOP e CEST", () => {
    recusa(pedido({ itens: [item({ ncm: "2106" })] }), /NCM/);
    recusa(pedido({ itens: [item({ cfop: "6102" })] }), /CFOP/);
    recusa(pedido({ itens: [item({ icms: { tipo: "SN", csosn: "500" } })] }), /CEST/);
  });
  test("desconto maior que o item e valores negativos", () => {
    recusa(pedido({ itens: [item({ desconto: "50" })] }), /desconto maior/);
    recusa(pedido({ itens: [item({ outros: "-1" })] }), /negativos/);
    recusa(pedido({ itens: [item({ quantidade: "0", valorBruto: "0" })] }), /quantidade/);
  });
  test("nota sem item, acima do teto da NFC-e ou fora de SP", () => {
    recusa(pedido({ itens: [] }), /pelo menos um item/);
    recusa(pedido({ itens: [item({ valorUnitario: "200000", valorBruto: "200000" })], pagamentos: [{ forma: "CREDITO", valor: "200000" }] }), /NF-e/);
    recusa(pedido({ emitente: { ...pedido().emitente, codigoMunicipio: "355" } }), /IBGE/);
  });
  test("justificativa curta na contingência", () => recusa(pedido({ contingencia: { inicio: new Date(), justificativa: "sem rede" } }), /15 caracteres/));
  test("pagamentos que não fecham com a nota", () => recusa(pedido({ pagamentos: [{ forma: "DINHEIRO", valor: "30" }] }), /não batem/));
  test("regras da SEFAZ que o XSD não confere", () => {
    const e = pedido().emitente;
    recusa(pedido({ itens: [item({ icms: { tipo: "NORMAL", cst: "40" } })] }), /Simples informa CSOSN/);
    recusa(pedido({ emitente: { ...e, crt: 3 }, itens: [item()] }), /regime normal informa CST/);
    recusa(pedido({ emitente: { ...e, crt: 3 }, itens: [item({ icms: { tipo: "NORMAL", cst: "40" } })] }), /IBS\/CBS/);
    recusa(pedido({ itens: [item({ cfop: "5929" })] }), /CFOP 5929/);
  });
  test("código numérico previsível ou igual ao número da nota", () => {
    for (const codigoNumerico of ["00000007", "12345678", "55555555", "4071832"]) {
      recusa(pedido({ numero: 7, codigoNumerico }), /código numérico/i);
    }
  });
  test("contingência que começa depois da emissão", () => {
    const depois = new Date(pedido().emissao.getTime() + 60_000);
    recusa(pedido({ contingencia: { inicio: depois, justificativa: "SEFAZ sem resposta no envio" } }), /depois da emissão/);
  });
  test("justificativa que fica curta depois da limpeza dos caracteres", () => {
    recusa(pedido({ contingencia: { inicio: pedido().emissao, justificativa: "sem rede 😀😀😀😀😀😀😀😀" } }), /15 caracteres/);
  });
  test("erros do motor são PedidoFiscalInvalido", () => expect(() => montarNfce(pedido({ itens: [] }))).toThrow(PedidoFiscalInvalido));
});

describe("validação no XSD", () => {
  test("um XML propositalmente errado é recusado, com valores longos mascarados", async () => {
    const n = await gerar(pedido({ consumidor: { cpf: "52998224725" } }));
    const errado = n.xml.replace("<CPF>52998224725</CPF>", "<CPF>529982247259999</CPF>");
    const r = await validarNfce(errado);
    expect(r.valido).toBe(false);
    if (!r.valido) {
      expect(r.erros.join(" ")).toMatch(/CPF/);
      expect(r.erros.join(" ")).not.toMatch(/529982247259999/);
    }
  });

  test("o motor não devolve nota que o XSD recusa", async () => {
    // tBand tem 2 dígitos no leiaute: um código errado vindo do cadastro não passa.
    const p = pedido({ pagamentos: [{ forma: "CREDITO", valor: "39.90", bandeiraCodigo: "2" }] });
    await expect(gerarNfce(p, credencial, CSC_DE_TESTE)).rejects.toBeInstanceOf(XmlForaDoSchema);
  });

  test("campo fora de ordem é recusado", async () => {
    const n = await gerar(pedido());
    const r = await validarNfce(n.xml.replace("<natOp>VENDA</natOp><mod>65</mod>", "<mod>65</mod><natOp>VENDA</natOp>"));
    expect(r.valido).toBe(false);
  });
});
