// Dados do DANFE NFC-e (cupom de 80 mm) lidos do XML autorizado: o que sai impresso é o que a SEFAZ autorizou.
import qrcode from "qrcode";

import { prisma } from "../../../config/database.js";
import { conflito, naoEncontrado } from "../../pdv/pdv.erros.js";
import { blocoDaResposta, campoDaResposta } from "../sefaz.js";
import { TEXTO_HOMOLOGACAO } from "../nfce/montar.js";
import { xmlDe } from "./emissao.service.js";

const NOME_DO_TPAG: Record<string, string> = {
  "01": "Dinheiro", "03": "Cartão de crédito", "04": "Cartão de débito", "10": "Vale-alimentação", "11": "Vale-refeição",
  "17": "Pix", "20": "Pix", "90": "Sem pagamento", "99": "Outros",
};

const todos = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`, "g"))].map((m) => m[0]);
const valor = (xml: string, tag: string) => campoDaResposta(xml, tag) ?? "0.00";

/** Chave em 11 grupos de 4 dígitos, como o DANFE pede. */
export const chaveEmGrupos = (chave: string) => chave.replace(/(\d{4})(?=\d)/g, "$1 ");

/** CPF/CNPJ do consumidor no cupom: só os dois últimos dígitos (o documento inteiro fica no XML guardado). */
function consumidorMascarado(xml: string) {
  const dest = blocoDaResposta(xml, "dest");
  if (!dest) return null;
  const cpf = campoDaResposta(dest, "CPF");
  if (cpf) return { tipo: "CPF", texto: `***.***.***-${cpf.slice(-2)}` };
  const cnpj = campoDaResposta(dest, "CNPJ");
  return cnpj ? { tipo: "CNPJ", texto: `**.***.***/****-${cnpj.slice(-2)}` } : null;
}

export function lerDanfe(xml: string) {
  const emit = blocoDaResposta(xml, "emit") ?? "";
  const ender = blocoDaResposta(emit, "enderEmit") ?? "";
  const total = blocoDaResposta(xml, "ICMSTot") ?? "";
  const pag = blocoDaResposta(xml, "pag") ?? "";
  const ambiente = campoDaResposta(xml, "tpAmb") === "1" ? "PRODUCAO" : "HOMOLOGACAO";
  return {
    ambiente,
    avisoHomologacao: ambiente === "HOMOLOGACAO" ? TEXTO_HOMOLOGACAO : null,
    emitente: {
      razaoSocial: campoDaResposta(emit, "xNome"), nomeFantasia: campoDaResposta(emit, "xFant"),
      cnpj: campoDaResposta(emit, "CNPJ"), ie: campoDaResposta(emit, "IE"),
      endereco: [campoDaResposta(ender, "xLgr"), campoDaResposta(ender, "nro"), campoDaResposta(ender, "xBairro"), campoDaResposta(ender, "xMun"), campoDaResposta(ender, "UF")].filter(Boolean).join(", "),
    },
    itens: todos(xml, "det").map((det) => ({
      codigo: campoDaResposta(det, "cProd"), descricao: campoDaResposta(det, "xProd"), quantidade: campoDaResposta(det, "qCom"),
      unidade: campoDaResposta(det, "uCom"), valorUnitario: campoDaResposta(det, "vUnCom"), valor: campoDaResposta(det, "vProd"),
    })),
    totais: {
      produtos: valor(total, "vProd"), desconto: valor(total, "vDesc"), outros: valor(total, "vOutro"), total: valor(total, "vNF"),
      tributosAproximados: valor(total, "vTotTrib"),
    },
    pagamentos: todos(pag, "detPag").map((d) => {
      const tPag = campoDaResposta(d, "tPag") ?? "99";
      return { forma: NOME_DO_TPAG[tPag] ?? "Outros", valor: valor(d, "vPag") };
    }),
    troco: valor(pag, "vTroco"),
    numero: campoDaResposta(xml, "nNF"), serie: campoDaResposta(xml, "serie"), emissao: campoDaResposta(xml, "dhEmi"),
    consumidor: consumidorMascarado(xml),
    qrCode: campoDaResposta(xml, "qrCode"),
    urlConsulta: campoDaResposta(xml, "urlChave"),
    protocolo: campoDaResposta(blocoDaResposta(xml, "protNFe") ?? "", "nProt"),
    autorizadaEm: campoDaResposta(blocoDaResposta(xml, "protNFe") ?? "", "dhRecbto"),
  };
}

/** Mensagem obrigatória do DANFE da NFC-e em contingência, em destaque, enquanto pendente (MOC, DANFE NFC-e, 2.1.8). */
export const AVISO_DE_CONTINGENCIA = ["EMITIDA EM CONTINGÊNCIA", "Pendente de autorização"] as const;

/**
 * DANFE da nota autorizada ou da emitida em contingência (com o aviso). Conta dividida: a nota de cada parte.
 * Em contingência o XML é o assinado (sem protocolo); depois de transmitida, o autorizado.
 */
export async function dadosDoDanfe(pedidoId: string, parteId: string | null = null) {
  const nota = await prisma.notaFiscal.findFirst({ where: { pedidoId, parteId, estado: { in: ["AUTORIZADA", "CONTINGENCIA_PENDENTE"] } }, orderBy: { createdAt: "desc" } });
  if (!nota) {
    const existe = await prisma.pdvPedido.findUnique({ where: { id: pedidoId }, select: { id: true } });
    if (!existe) throw naoEncontrado("Pedido");
    throw conflito(parteId ? "Esta parte não tem nota fiscal autorizada." : "Esta conta não tem nota fiscal autorizada.");
  }
  const pendente = nota.estado === "CONTINGENCIA_PENDENTE";
  if (!pendente && !nota.xmlAutorizadoGz) throw conflito("A nota autorizada está sem o XML de autorização. Fale com o suporte.");
  const xml = xmlDe(pendente ? nota.xmlAssinadoGz : nota.xmlAutorizadoGz!);
  // O texto do QR Code vem da própria nota gravada (no XML ele está com & escapado).
  const qrCodeSvg = nota.urlQrCode ? await qrcode.toString(nota.urlQrCode, { type: "svg", errorCorrectionLevel: "M", margin: 0 }) : null;
  return {
    ...lerDanfe(xml), qrCode: nota.urlQrCode, qrCodeSvg, chave: nota.chave, chaveEmGrupos: chaveEmGrupos(nota.chave),
    avisoContingencia: pendente ? [...AVISO_DE_CONTINGENCIA] : null,
  };
}
