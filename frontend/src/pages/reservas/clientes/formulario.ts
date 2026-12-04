// Campos da ficha do cliente: o que a tela edita e o que segue para o servidor.
import type { CadastroDoCliente, DadosDoCliente } from "../../../api/customers";
import { telefoneLegivel, telefonePronto } from "../formato";

const MAX_TAGS = 20;
const MAX_TAG = 40;
const ANO_MINIMO = 1900;
/** Sem ano informado, vale um bissexto: 29/02 é aniversário válido. */
const ANO_BISSEXTO = 2000;

export type ValoresDoCliente = {
  nome: string; telefone: string; whatsapp: boolean; telefone2: string; email: string; dia: string; mes: string; ano: string;
  cidade: string; bairro: string; origem: string; empresa: string; tags: string; observacao: string;
};

export const VALORES_VAZIOS: ValoresDoCliente = {
  nome: "", telefone: "", whatsapp: true, telefone2: "", email: "", dia: "", mes: "", ano: "",
  cidade: "", bairro: "", origem: "", empresa: "", tags: "", observacao: "",
};

export const valoresDoCliente = (c: CadastroDoCliente): ValoresDoCliente => ({
  nome: c.name, telefone: telefoneLegivel(c.phone), whatsapp: c.isWhatsapp, telefone2: telefoneLegivel(c.secondaryPhone), email: c.email ?? "",
  dia: String(c.birthDay ?? ""), mes: String(c.birthMonth ?? ""), ano: String(c.birthYear ?? ""),
  cidade: c.city ?? "", bairro: c.neighborhood ?? "", origem: c.source?.id ?? "", empresa: c.companyName ?? "",
  tags: c.tags.join(", "), observacao: c.notes ?? "",
});

const listaDeTags = (texto: string) => [...new Set(texto.split(",").map((t) => t.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean))];

function problemaNoAniversario({ dia, mes, ano }: ValoresDoCliente, anoAtual: number) {
  if (!dia && !mes && !ano) return null;
  if (!dia || !mes) return "Informe o dia e o mês do aniversário.";
  if (ano && (!/^\d{4}$/.test(ano) || Number(ano) < ANO_MINIMO || Number(ano) > anoAtual)) return "Confira o ano do aniversário.";
  const ultimoDia = new Date(Date.UTC(ano ? Number(ano) : ANO_BISSEXTO, Number(mes), 0)).getUTCDate();
  return /^\d{1,2}$/.test(dia) && Number(dia) >= 1 && Number(dia) <= ultimoDia ? null : "Essa data de aniversário não existe.";
}

export function oQueFalta(v: ValoresDoCliente, anoAtual: number): string | null {
  if (v.nome.trim().length < 2) return "Informe o nome.";
  if (!telefonePronto(v.telefone)) return "Informe o telefone com DDD.";
  if (v.telefone2.trim() && !telefonePronto(v.telefone2)) return "Confira o segundo telefone.";
  const tags = listaDeTags(v.tags);
  if (tags.length > MAX_TAGS) return `Use no máximo ${MAX_TAGS} tags.`;
  if (tags.some((t) => t.length > MAX_TAG)) return `Cada tag pode ter até ${MAX_TAG} letras.`;
  return problemaNoAniversario(v, anoAtual);
}

const ouNada = (texto: string) => texto.trim() || null;
const numeroOuNada = (texto: string) => (texto ? Number(texto) : null);

export const dadosParaEnvio = (v: ValoresDoCliente): DadosDoCliente => ({
  name: v.nome.trim(), phone: v.telefone.trim(), isWhatsapp: v.whatsapp, secondaryPhone: ouNada(v.telefone2), email: ouNada(v.email),
  birthDay: numeroOuNada(v.dia), birthMonth: numeroOuNada(v.mes), birthYear: numeroOuNada(v.ano),
  city: ouNada(v.cidade), neighborhood: ouNada(v.bairro), sourceId: v.origem || null, tags: listaDeTags(v.tags),
  companyName: ouNada(v.empresa), notes: ouNada(v.observacao),
});
