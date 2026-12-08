import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdvFiscal, type CadastrosFiscais, type EmitenteEntrada, type ProdutoFiscal } from "../../../api/pdvFiscal";
import { detalhesDoPagamento } from "../Fechamento";
import { emitenteDaEmpresa, EmitenteECertificado } from "../fiscal/EmitenteECertificado";
import { emPedacos, lerTabelaIbpt, separar } from "../fiscal/ibpt";
import { paraEnvio, ProdutosFiscais } from "../fiscal/ProdutosFiscais";

// Dados fictícios.
const dados: CadastrosFiscais = {
  emitente: {
    companyId: "e1", cnpj: "11222333000181", inscricaoEstadual: "123456789012", razaoSocial: "Restaurante Fictício Ltda", nomeFantasia: "Fictício",
    logradouro: "Rua das Amostras", numero: "100", complemento: null, bairro: "Centro", codigoMunicipio: "3550308", municipio: "São Paulo",
    uf: "SP", cep: "01000000", telefone: null, crt: "SIMPLES", ambiente: "HOMOLOGACAO", serieNfce: 1, taxaServicoNaNota: "FORA_DA_NOTA",
    idCscHomologacao: "000001", idCscProducao: null, cscHomologacaoConfigurado: true, cscProducaoConfigurado: false, atualizadoEm: "2026-12-07T12:00:00Z",
  },
  certificado: {
    id: "c1", titular: "EMPRESA FICTICIA LTDA", cnpj: "11222333000181", validoDe: "2026-01-01T00:00:00Z", validoAte: "2027-01-10T00:00:00Z",
    impressaoDigital: "AA:BB", enviadoEm: "2026-12-07T12:00:00Z", diasParaVencer: 20, vencido: false, venceEmBreve: true,
  },
  credenciadoras: [],
  empresas: [{ id: "e1", tradeName: "Fictício", legalName: "Restaurante Fictício Ltda", cnpj: "11.222.333/0001-81", stateRegistration: null, phone: null, zipCode: null, address: null, addressNumber: null, addressComplement: null, neighborhood: null, city: null, state: null }],
  produtos: { ativos: 2, completos: 1, incompletos: 1 },
  tributos: null,
  chaveMestraConfigurada: true,
  producaoLiberada: false, emitirNfce: false, temErp: true,
};

const produto = (p: Partial<ProdutoFiscal>): ProdutoFiscal => ({
  id: "p1", codigo: "PE01", nome: "Prato executivo", ativo: true, categoria: "Pratos", conferidoEm: null, completo: false,
  pendencias: ["CSOSN"], semTributoAproximado: false, ncm: "21069090", cest: null, cfop: "5102", origem: 0, cstIcms: null, csosn: null,
  cClassTrib: null, cstIbsCbs: null, ...p,
});

vi.mock("../../../api/pdvFiscal", async (original) => ({
  ...(await original<typeof import("../../../api/pdvFiscal")>()),
  pdvFiscal: {
    produtos: vi.fn(async () => [produto({}), produto({ id: "p2", codigo: "SC01", nome: "Suco natural", completo: true, pendencias: [] })]),
    salvarProduto: vi.fn(async () => produto({})),
    aplicarEmLote: vi.fn(async (ids: string[]) => ({ aplicados: ids.length })),
    salvarCsc: vi.fn(async () => dados.emitente),
    salvarEmitente: vi.fn(async () => dados.emitente),
    enviarCertificado: vi.fn(),
  },
}));

afterEach(() => vi.clearAllMocks());

describe("arquivo do IBPT", () => {
  const CABECALHO = "codigo;ex;tipo;descricao;nacionalfederal;importadosfederal;estadual;municipal;vigenciainicio;vigenciafim;chave;versao;fonte";

  test("lê só as linhas de NCM, com aspas, vírgula decimal e datas brasileiras", () => {
    const arquivo = [
      CABECALHO,
      '21069090;;0;"Preparações; outras";13,45;15,20;18,00;0,00;01/11/2026;31/01/2027;ABC;26.1.A;IBPT/empresometro.com.br',
      "0101;;1;Serviço qualquer;10;10;0;5;01/11/2026;31/01/2027;ABC;26.1.A;IBPT",
      "22029900;01;0;Bebida;11.1;12;18;;01/11/2026;31/01/2027;ABC;26.1.A;IBPT",
      "",
    ].join("\r\n");
    expect(lerTabelaIbpt(arquivo)).toEqual({
      versao: "26.1.A", fonte: "IBPT/empresometro.com.br", vigenciaInicio: "2026-11-01", vigenciaFim: "2027-01-31",
      linhas: [
        { ncm: "21069090", ex: "", federalNacional: "13.45", federalImportado: "15.20", estadual: "18.00", municipal: "0.00" },
        { ncm: "22029900", ex: "01", federalNacional: "11.1", federalImportado: "12", estadual: "18", municipal: "0" },
      ],
    });
  });

  test("arquivo que não é do IBPT ou sem NCM é recusado com o motivo", () => {
    expect(() => lerTabelaIbpt("a;b\n1;2")).toThrow(/falta a coluna "codigo"/);
    expect(() => lerTabelaIbpt(`${CABECALHO}\n0101;;1;S;1;1;1;1;01/11/2026;31/01/2027;x;v;f`)).toThrow(/nenhuma linha de NCM/);
  });

  test("aspas duplicadas dentro do campo e pedaços do tamanho pedido", () => {
    expect(separar('a;"b ""c"" d";e')).toEqual(["a", 'b "c" d', "e"]);
    const tabela = { versao: "v", fonte: "f", vigenciaInicio: "2026-01-01", vigenciaFim: "2026-12-31", linhas: Array.from({ length: 5 }, (_, i) => ({ ncm: `0000000${i}`, ex: "", federalNacional: "1", federalImportado: "1", estadual: "1", municipal: "1" })) };
    expect(emPedacos(tabela, 2).map((p) => p.linhas.length)).toEqual([2, 2, 1]);
  });

  test("um pedaço do tamanho padrão cabe no limite de 64 kB do /pdv", () => {
    const linha = { ncm: "21069090", ex: "01", federalNacional: "100.00", federalImportado: "100.00", estadual: "100.00", municipal: "100.00" };
    const tabela = { versao: "26.1.A", fonte: "IBPT/empresometro.com.br", vigenciaInicio: "2026-11-01", vigenciaFim: "2027-01-31", linhas: Array.from({ length: 1000 }, () => linha) };
    const [primeiro] = emPedacos(tabela);
    expect(new TextEncoder().encode(JSON.stringify(primeiro)).length).toBeLessThan(64 * 1024);
  });
});

describe("regras da tela", () => {
  test("pagamento: cartão leva bandeira e credenciadora; outro exige descrição; dinheiro não leva nada", () => {
    expect(detalhesDoPagamento("CREDITO", "01", "", "")).toEqual({ bandeiraCodigo: "01", credenciadoraId: undefined });
    expect(detalhesDoPagamento("DEBITO", "", "cr1", "")).toEqual({ bandeiraCodigo: undefined, credenciadoraId: "cr1" });
    expect(detalhesDoPagamento("OUTRO", "", "", " ")).toEqual({ erro: expect.stringMatching(/Descreva/) });
    expect(detalhesDoPagamento("OUTRO", "", "", " transferência ")).toEqual({ descricaoOutro: "transferência" });
    expect(detalhesDoPagamento("DINHEIRO", "01", "cr1", "x")).toEqual({});
  });

  test("produto: edição manda tudo (vazio apaga); lote manda só o preenchido", () => {
    const campos = { ncm: "21069090", cest: "", cfop: "5102", origem: "0", cstIcms: "", csosn: "102", cClassTrib: "", cstIbsCbs: "" };
    expect(paraEnvio(campos, false)).toEqual({ ncm: "21069090", cest: "", cfop: "5102", origem: 0, cstIcms: "", csosn: "102", cClassTrib: "", cstIbsCbs: "" });
    expect(paraEnvio(campos, true)).toEqual({ ncm: "21069090", cfop: "5102", origem: 0, csosn: "102" });
    expect(paraEnvio({ ...campos, origem: "" }, false).origem).toBeNull();
  });

  test("emitente vem da empresa do ERP sem perder o que a empresa não tem", () => {
    const atual = { codigoMunicipio: "3550308", cep: "01000000", uf: "SP" } as EmitenteEntrada;
    const empresa = { ...dados.empresas[0], state: "sp", city: "São Paulo" };
    expect(emitenteDaEmpresa(empresa, atual)).toMatchObject({ companyId: "e1", cnpj: "11222333000181", razaoSocial: "Restaurante Fictício Ltda", uf: "SP", cep: "01000000", codigoMunicipio: "3550308" });
  });
});

describe("Fiscal do PDV: telas", () => {
  test("quem só vê não tem botões de salvar nem de enviar certificado; o CSC aparece só como cadastrado", () => {
    render(<EmitenteECertificado dados={dados} podeAdministrar={false} aoSalvar={() => undefined} />);
    expect(screen.queryByRole("button", { name: /Salvar emitente/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Enviar certificado/ })).toBeNull();
    expect(screen.getByText("cadastrado (identificador 000001)")).toBeTruthy();
    expect(screen.getByText(/Vence em 20 dia/)).toBeTruthy();
  });

  test("o CSC some da tela depois de salvar", async () => {
    render(<EmitenteECertificado dados={dados} podeAdministrar aoSalvar={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Identificador/), { target: { value: "2" } });
    const campo = screen.getByLabelText(/^CSC/) as HTMLInputElement;
    expect(campo.type).toBe("password");
    fireEvent.change(campo, { target: { value: "AbCdEf0123456789XyZ0" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar CSC" }));
    await waitFor(() => expect(pdvFiscal.salvarCsc).toHaveBeenCalledWith("HOMOLOGACAO", "2", "AbCdEf0123456789XyZ0"));
    await waitFor(() => expect(campo.value).toBe(""));
  });

  test("A1 (g): sem ERP (servidor da loja), não há empresa para escolher e o emitente sai sem empresa", async () => {
    render(<EmitenteECertificado dados={{ ...dados, temErp: false, empresas: [] }} podeAdministrar aoSalvar={() => undefined} />);
    expect(screen.queryByLabelText(/Empresa do cadastro/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Salvar emitente" }));
    await waitFor(() => expect(pdvFiscal.salvarEmitente).toHaveBeenCalledWith(expect.objectContaining({ companyId: null, cnpj: "11222333000181" })));
  });

  test("com ERP, a empresa do cadastro aparece e vai no emitente", async () => {
    render(<EmitenteECertificado dados={dados} podeAdministrar aoSalvar={() => undefined} />);
    expect(screen.getByLabelText(/Empresa do cadastro/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Salvar emitente" }));
    await waitFor(() => expect(pdvFiscal.salvarEmitente).toHaveBeenCalledWith(expect.objectContaining({ companyId: "e1" })));
  });

  test("produção fica desabilitada enquanto o servidor não libera", () => {
    render(<EmitenteECertificado dados={dados} podeAdministrar aoSalvar={() => undefined} />);
    // A primeira é a do emitente; a do CSC pode ser produção (cadastrar o CSC antes de liberar é o caminho).
    const [producao, doCsc] = screen.getAllByRole("option", { name: "Produção" }) as HTMLOptionElement[];
    expect(doCsc.disabled).toBe(false);
    expect(producao.disabled).toBe(true);
  });

  test("produtos: lista com pendências, marca dois e aplica em lote só o que foi preenchido", async () => {
    render(<ProdutosFiscais crt="SIMPLES" podeEditar aoSalvar={() => undefined} />);
    expect(await screen.findByText("Falta: CSOSN")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Marcar Prato executivo" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Marcar Suco natural" }));
    const lote = screen.getByRole("form", { name: "Aplicar a 2 produto(s) marcado(s)" });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText("Preencha ao menos um campo para aplicar.")).toBeTruthy();
    fireEvent.change(lote.querySelector("input[maxlength='3']")!, { target: { value: "102" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(pdvFiscal.aplicarEmLote).toHaveBeenCalledWith(["p1", "p2"], { csosn: "102" }));
    expect(await screen.findByText("Aplicado a 2 produto(s).")).toBeTruthy();
  });

  test("produtos: sem permissão de editar, nada de marcar ou editar", async () => {
    render(<ProdutosFiscais crt="SIMPLES" podeEditar={false} aoSalvar={() => undefined} />);
    await screen.findByText("Falta: CSOSN");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Editar cadastro fiscal/ })).toBeNull();
  });
});
