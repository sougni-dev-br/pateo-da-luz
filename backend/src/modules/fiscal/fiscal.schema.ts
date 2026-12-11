import { z } from "zod";

import { cnpjValido } from "../pdv/documento.js";
import { autorizacaoSchema, clientId, id, texto } from "../pdv/pdv.schema.js";

const digitos = (n: number | [number, number], rotulo: string) => {
  const [min, max] = Array.isArray(n) ? n : [n, n];
  return z.string().trim().transform((v) => v.replace(/[.\-/\s]/g, ""))
    .refine((v) => /^\d+$/.test(v) && v.length >= min && v.length <= max, `${rotulo} inválido`);
};

/** Texto opcional: vazio ou null viram null (apagar o campo); ausente fica ausente (não mexer). */
const opcional = (schema: z.ZodType<string, z.ZodTypeDef, unknown>) =>
  z.union([z.literal(""), z.null(), schema]).optional()
    .transform((v): string | null | undefined => (v === "" ? null : v));

export const cnpj = digitos(14, "CNPJ").refine(cnpjValido, "CNPJ inválido (confira os dígitos)");

export const emitenteSchema = z.object({
  companyId: id.nullish(),
  cnpj,
  inscricaoEstadual: digitos([2, 14], "inscrição estadual"),
  razaoSocial: texto(60).refine((v) => v.length >= 2, "informe a razão social"),
  nomeFantasia: opcional(texto(60)),
  logradouro: texto(60).refine((v) => v.length >= 2, "informe o logradouro"),
  numero: texto(60).refine((v) => v.length >= 1, "informe o número"),
  complemento: opcional(texto(60)),
  bairro: texto(60).refine((v) => v.length >= 2, "informe o bairro"),
  codigoMunicipio: digitos(7, "código IBGE do município"),
  municipio: texto(60).refine((v) => v.length >= 2, "informe o município"),
  uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF inválida"),
  cep: digitos(8, "CEP"),
  telefone: opcional(digitos([10, 14], "telefone")),
  crt: z.enum(["SIMPLES", "SIMPLES_EXCESSO", "NORMAL", "MEI"]),
  ambiente: z.enum(["HOMOLOGACAO", "PRODUCAO"]),
  serieNfce: z.coerce.number().int().min(0).max(889),
  taxaServicoNaNota: z.enum(["FORA_DA_NOTA", "OUTRAS_DESPESAS"]),
});

/** O .pfx vem em base64 (cabe no limite de 64 kB do /pdv). A senha só passa por aqui e é cifrada. */
export const certificadoSchema = z.object({
  arquivoBase64: z.string().trim().min(100, "arquivo vazio").max(60_000, "arquivo grande demais para um certificado A1")
    .refine((v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v), "arquivo inválido"),
  senha: z.string().min(1, "informe a senha do certificado").max(100, "senha longa demais"),
});

export const cscSchema = z.object({
  ambiente: z.enum(["HOMOLOGACAO", "PRODUCAO"]),
  idCsc: digitos([1, 6], "identificador do CSC"),
  csc: z.string().trim().regex(/^[A-Za-z0-9]{16,36}$/, "o CSC tem de 16 a 36 letras e números"),
});

/** Campos fiscais do produto. Vazio apaga o campo (o produto fica incompleto até alguém preencher de novo). */
export const camposFiscaisSchema = z.object({
  ncm: opcional(digitos(8, "NCM")),
  cest: opcional(digitos(7, "CEST")),
  cfop: opcional(digitos(4, "CFOP").refine((v) => v.startsWith("5"), "na NFC-e o CFOP começa com 5")),
  // Vazio e null antes do número: com coerção, null e "" virariam 0 (Nacional) e o produto pareceria completo.
  origem: z.union([z.literal(""), z.null(), z.number().int().min(0).max(8), z.string().regex(/^[0-8]$/, "origem inválida").transform(Number)])
    .optional().transform((v) => (v === "" ? null : v)),
  cstIcms: opcional(digitos(2, "CST do ICMS")),
  csosn: opcional(digitos(3, "CSOSN")),
  cClassTrib: opcional(digitos(6, "cClassTrib")),
  cstIbsCbs: opcional(digitos(3, "CST do IBS/CBS")),
}).refine((c) => !(c.cstIcms && c.csosn), "informe CST do ICMS ou CSOSN, não os dois");

export const aplicarFiscalSchema = z.object({
  produtoIds: z.array(id).min(1, "escolha ao menos um produto").max(500, "no máximo 500 produtos por vez")
    .refine((l) => new Set(l).size === l.length, "produto repetido"),
  campos: camposFiscaisSchema,
});

export const filtroProdutosFiscaisSchema = z.object({
  situacao: z.enum(["todos", "incompletos", "completos"]).default("todos"),
});

const aliquota = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(",", "."))
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, "alíquota inválida");
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data inválida (AAAA-MM-DD)");

/** Um pedaço do arquivo do IBPT, já lido pela tela (só as linhas de NCM). */
export const tributosSchema = z.object({
  versao: texto(20).refine((v) => v.length >= 1, "informe a versão da tabela"),
  fonte: texto(60).refine((v) => v.length >= 1, "informe a fonte"),
  vigenciaInicio: data,
  vigenciaFim: data,
  linhas: z.array(z.object({
    ncm: digitos(8, "NCM"),
    ex: z.string().trim().max(3).regex(/^\d*$/, "EX inválido").default(""),
    federalNacional: aliquota,
    federalImportado: aliquota,
    estadual: aliquota,
    municipal: aliquota,
  })).min(1).max(400, "mande no máximo 400 linhas por vez"),
}).refine((t) => t.vigenciaFim >= t.vigenciaInicio, "a vigência termina antes de começar");

export const credenciadoraSchema = z.object({
  nome: texto(60).refine((v) => v.length >= 2, "informe o nome"),
  cnpj,
  padrao: z.boolean().default(false),
  ativo: z.boolean().default(true),
});

export const maquininhaSchema = z.object({
  nome: texto(40).refine((v) => v.length >= 2, "informe o nome"),
  credenciadoraId: z.string().min(1, "escolha a credenciadora").max(40),
  ativo: z.boolean().default(true),
});

/** Liga ou desliga a emissão da NFC-e no fechamento da conta. */
export const emissaoSchema = z.object({ emitirNfce: z.boolean() });

/** Exportação para o contador: o mês, em Brasília. */
export const exportacaoSchema = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "mês inválido (use AAAA-MM)") });

/** Cancelamento da NFC-e em até 30 min (D-F2-6): justificativa do leiaute (15 a 255) e supervisor. */
export const cancelarNotaSchema = z.object({
  clientId,
  justificativa: z.string().trim().min(15, "a justificativa precisa de pelo menos 15 caracteres").max(255, "a justificativa vai até 255 caracteres"),
  autorizacao: autorizacaoSchema,
});

/** Cancelamento por substituição (110112): só a autorização do supervisor; o PDV monta tudo das duas notas gravadas. */
export const substituicaoSchema = z.object({ autorizacao: autorizacaoSchema });

/** Ocorrência depois dos 30 min: o PDV não cancela; o contador decide. */
export const ocorrenciaFiscalSchema = z.object({
  clientId,
  motivo: z.string().trim().min(3, "informe o motivo").max(500, "o motivo vai até 500 caracteres"),
  autorizacao: autorizacaoSchema,
});
