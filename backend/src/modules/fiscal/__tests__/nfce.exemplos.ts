// Pedidos fictícios para os testes do motor da NFC-e. Nenhum dado real.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { credencialDoPfx } from "../nfce/assinar.js";
import type { ItemFiscal, PedidoFiscal } from "../nfce/tipos.js";

export const PFX_VALIDO = readFileSync(join(__dirname, "fixtures", "teste-valido.pfx"));
export const SENHA_DO_PFX = "senha-de-teste";
export const credencialDeTeste = () => credencialDoPfx(PFX_VALIDO, SENHA_DO_PFX);
export const CSC_DE_TESTE = { id: "000001", codigo: "CSCFICTICIODETESTE0000000000000000AA" };

export const EMISSAO = new Date("2026-12-07T15:30:00-03:00");

export function item(parcial: Partial<ItemFiscal> = {}): ItemFiscal {
  return {
    codigo: "101", descricao: "Prato executivo", ncm: "21069090", cfop: "5102", unidade: "UN",
    quantidade: "1", valorUnitario: "39.90", valorBruto: "39.90", desconto: "0", outros: "0", origem: 0,
    icms: { tipo: "SN", csosn: "102" }, pis: { tipo: "OUTR_ZERADO", cst: "49" }, cofins: { tipo: "OUTR_ZERADO", cst: "49" },
    ...parcial,
  };
}

export function pedido(parcial: Partial<PedidoFiscal> = {}): PedidoFiscal {
  return {
    ambiente: "HOMOLOGACAO",
    emitente: {
      cnpj: "11222333000181", ie: "110042490114", razaoSocial: "EMPRESA FICTICIA DE TESTE LTDA", nomeFantasia: "Restaurante Fictício",
      logradouro: "Avenida Exemplo", numero: "100", bairro: "Centro", codigoMunicipio: "3550308", municipio: "São Paulo",
      uf: "SP", cep: "01310-100", crt: 1,
    },
    serie: 1, numero: 1, codigoNumerico: "40718325", emissao: EMISSAO,
    itens: [item()],
    pagamentos: [{ forma: "DINHEIRO", valor: "39.90" }],
    troco: "0", taxaServicoForaDaNota: "0", versaoDoAplicativo: "PateoPDV 2.0",
    ...parcial,
  };
}
