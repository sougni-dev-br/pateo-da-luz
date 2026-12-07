import { prisma } from "../../config/database.js";
import { hojeEmSaoPaulo } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { filtroDeClientes } from "./customers.filters.js";
import type { CANAIS_DE_CONTATO, FiltroDeClientes } from "./customers.schema.js";
import { ErroDeCliente, type Autor } from "./customers.service.js";

// Lista para campanhas (LGPD): SOMENTE quem consentiu, sem anotações, com registro de quem tirou.

const MAX_LINHAS = 20_000;
const CANAL: Record<(typeof CANAIS_DE_CONTATO)[number], string> = {
  TELEFONE: "Telefone", WHATSAPP: "WhatsApp", INSTAGRAM: "Instagram", PRESENCIAL: "Presencial", SITE: "Site", OUTRO: "Outro",
};

const CAMPOS = {
  name: true, phone: true, isWhatsapp: true, email: true, birthDay: true, birthMonth: true, city: true, neighborhood: true,
  companyName: true, source: { select: { name: true } }, tags: true, consentAt: true, consentChannel: true,
} as const;

const CABECALHO = ["Nome", "Telefone", "WhatsApp", "E-mail", "Aniversário", "Cidade", "Bairro", "Empresa", "Origem", "Tags", "Consentimento em", "Canal"];

/** Planilha executa célula que começa assim; o apóstrofo a mantém como texto. */
const celula = (valor: string) => `"${(/^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor).replace(/"/g, '""')}"`;

/** Número brasileiro sai legível (e sem o "+", que a planilha leria como conta). */
function telefoneLegivel(e164: string) {
  const br = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(e164);
  return br ? `(${br[1]}) ${br[2]}-${br[3]}` : e164;
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");
const dataBR = (data: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(data);

export async function exportarClientes(filtro: FiltroDeClientes, autor: Autor) {
  const clientes = await prisma.customer.findMany({
    where: { ...filtroDeClientes(filtro), marketingConsent: true },
    select: CAMPOS,
    orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    take: MAX_LINHAS + 1,
  });
  if (clientes.length > MAX_LINHAS) throw new ErroDeCliente(400, "São mais de 20.000 clientes: use um filtro para exportar em partes.");

  const linhas = clientes.map((c) => [
    c.name, c.phone ? telefoneLegivel(c.phone) : "", c.isWhatsapp ? "Sim" : "Não", c.email ?? "",
    c.birthDay && c.birthMonth ? `${doisDigitos(c.birthDay)}/${doisDigitos(c.birthMonth)}` : "",
    c.city ?? "", c.neighborhood ?? "", c.companyName ?? "", c.source?.name ?? "", c.tags.join(", "),
    c.consentAt ? dataBR(c.consentAt) : "", c.consentChannel ? CANAL[c.consentChannel] : "",
  ]);
  // Antes de entregar: se o registro falhar, o arquivo não sai. Só os nomes dos filtros, nunca o conteúdo.
  await auditLog({ ...autor, action: "EXPORT_CUSTOMERS_CSV", entity: "Customer", newValue: { linhas: linhas.length, filtros: Object.keys(filtro) } });
  const csv = [CABECALHO, ...linhas].map((linha) => linha.map(celula).join(";")).join("\r\n");
  return { arquivo: `clientes-marketing-${hojeEmSaoPaulo()}.csv`, conteudo: `\uFEFF${csv}` };
}
