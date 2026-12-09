// O resumo de uma NFC-e gravada para a conferência do cancelamento por substituição (110112): o que a SEFAZ compara
// entre a nota cancelada e a substituta (valor, ICMS, destinatário, itens). Lê o XML que o próprio motor gerou.
import type { NotaParaConferir } from "./evento-substituicao.js";

const campo = (xml: string, tag: string): string | undefined => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
const bloco = (xml: string, tag: string): string | undefined => {
  const inicio = xml.search(new RegExp(`<${tag}[ >]`));
  if (inicio < 0) return undefined;
  const abre = xml.indexOf(">", inicio) + 1;
  const fecha = xml.indexOf(`</${tag}>`, abre);
  return fecha < 0 ? undefined : xml.slice(abre, fecha);
};

export class NotaSemResumo extends Error {}

function obrigatorio(xml: string, tag: string): string {
  const valor = campo(xml, tag);
  if (valor === undefined) throw new NotaSemResumo(`O XML da nota não tem o campo ${tag}.`);
  return valor;
}

/** `autorizadaEm`: quando a SEFAZ autorizou (só importa para a nota que será cancelada). */
export function resumirNota(xml: string, autorizadaEm: Date | null): NotaParaConferir {
  const chave = xml.match(/<infNFe[^>]*\sId="NFe(\d{44})"/)?.[1];
  if (!chave) throw new NotaSemResumo("O XML da nota não tem a chave de acesso.");
  const totais = bloco(xml, "ICMSTot");
  if (!totais) throw new NotaSemResumo("O XML da nota não tem os totais.");
  const dest = bloco(xml, "dest");
  const itens = [...xml.matchAll(/<det\s[^>]*>([\s\S]*?)<\/det>/g)].map((m) => {
    const prod = bloco(m[1], "prod") ?? "";
    return {
      codigo: obrigatorio(prod, "cProd"), ean: campo(prod, "cEAN") ?? null, descricao: obrigatorio(prod, "xProd"), ncm: obrigatorio(prod, "NCM"),
      cfop: obrigatorio(prod, "CFOP"), unidade: obrigatorio(prod, "uCom"), quantidade: obrigatorio(prod, "qCom"),
      valorUnitario: obrigatorio(prod, "vUnCom"), valorTotal: obrigatorio(prod, "vProd"), compoeTotal: campo(prod, "indTot") !== "0",
    };
  });
  if (itens.length === 0) throw new NotaSemResumo("O XML da nota não tem itens.");
  return {
    chave, emitidaEm: new Date(obrigatorio(xml, "dhEmi")), autorizadaEm,
    valorTotal: obrigatorio(totais, "vNF"), icmsTotal: obrigatorio(totais, "vICMS"),
    destinatario: dest ? (campo(dest, "CPF") ?? campo(dest, "CNPJ") ?? null) : null, itens,
  };
}
