// Entradas do PDV. Toda escrita leva `clientId` (UUID gerado no cliente): reenviar não duplica.
import { z } from "zod";

export const idValido = /^[A-Za-z0-9_-]{1,40}$/;
export const id = z.string().regex(idValido, "identificador inválido");
export const clientId = z.string().uuid("clientId deve ser um UUID");

/** O PostgreSQL recusa o caractere nulo; os demais de controle (menos tab e quebra de linha) são lixo. */
const semControle = (v: string) => ![...v].some((c) => c < " " && c !== "\t" && c !== "\n" && c !== "\r");
export const texto = (max: number) => z.string().trim().max(max, "texto muito longo").refine(semControle, "há um caractere inválido no texto");
export const motivo = texto(200).refine((v) => v.length >= 3, "informe o motivo");

const LIMITE_VALOR = 1_000_000;

/** Valor em R$ como texto ("12.50") ou número, com no máximo 2 casas. Nunca vira float no cálculo. */
export const valor = z.union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(",", "."))
  .refine((v) => /^\d{1,9}(\.\d{1,2})?$/.test(v), "valor inválido (use até 2 casas decimais)")
  .refine((v) => Number(v) <= LIMITE_VALOR, "valor alto demais");
export const valorPositivo = valor.refine((v) => Number(v) > 0, "o valor deve ser maior que zero");

export const quantidade = z.union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(",", "."))
  .refine((v) => /^\d{1,6}(\.\d{1,3})?$/.test(v), "quantidade inválida")
  .refine((v) => Number(v) > 0 && Number(v) <= 9999, "quantidade fora do intervalo");

export const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "horário inválido (HH:MM)");

export const FORMAS = ["DINHEIRO", "CREDITO", "DEBITO", "VALE_ALIMENTACAO", "VALE_REFEICAO", "PIX_ESTATICO", "OUTRO"] as const;

export const autorizacaoSchema = z.object({
  supervisorId: id,
  pin: z.string().regex(/^\d{6}$/, "PIN de 6 dígitos"),
});

const comAutorizacao = { autorizacao: autorizacaoSchema.optional() };

// ── Turno e sessão ──────────────────────────────────────────────────────────
export const abrirTurnoSchema = z.object({
  numero: z.union([z.literal(1), z.literal(2)]),
  fundoTroco: valor.optional(),
  fundos: z.array(z.object({ pontoCaixaId: id, fundoTroco: valor })).max(50)
    .refine((lista) => new Set(lista.map((f) => f.pontoCaixaId)).size === lista.length, "ponto de caixa repetido")
    .optional(),
  observacao: texto(300).optional(),
  liberacao: z.object({ supervisorId: id, pin: autorizacaoSchema.shape.pin, motivo }).optional(),
});

export const movimentoSchema = z.object({
  clientId,
  tipo: z.enum(["SANGRIA", "SUPRIMENTO"]),
  valor: valorPositivo,
  motivo,
  caixaId: id.optional(),
});

const contagens = z.array(z.object({ forma: z.enum(FORMAS), contado: valor })).max(FORMAS.length)
  .refine((lista) => new Set(lista.map((c) => c.forma)).size === lista.length, "forma repetida na contagem");

export const abrirCaixaSchema = z.object({ fundoTroco: valor, observacao: texto(300).optional() });
export const entregarCaixaSchema = z.object({ contagens, observacao: texto(300).optional() });
/** `senha`: no aparelho, quem confere digita a própria senha do PDV (a identificação da janela não basta). */
export const conferirCaixaSchema = z.object({ recontagens: contagens.optional(), justificativa: texto(500).optional(), senha: autorizacaoSchema.shape.pin.optional() });
export const encerrarVendasSchema = z.object({ observacao: texto(300).optional() });

export const abrirSessaoSchema = z.object({ terminalId: id });

// ── Comanda ─────────────────────────────────────────────────────────────────
export const abrirComandaSchema = z.object({
  clientId,
  mesaId: id.optional(),
  pessoas: z.number().int().min(1).max(99).default(1),
  /** Legado da Fase 1: a sessão agora vem do cabeçalho X-Pdv-Sessao; se vier aqui, tem de ser a mesma. */
  sessaoId: id.optional(),
});

export const transferirComandaSchema = z.object({ clientId, mesaId: id, motivo });
export const juntarComandasSchema = z.object({ clientId, origemId: id, motivo });

// ── Itens ───────────────────────────────────────────────────────────────────
export const lancarItensSchema = z.object({
  itens: z.array(z.object({
    clientId,
    produtoId: id,
    quantidade,
    modificadorIds: z.array(id).max(20).default([]),
    observacao: texto(140).optional(),
  })).min(1, "nenhum item").max(50, "itens demais de uma vez"),
});

export const cancelarItemSchema = z.object({ clientId, motivo, autorizacao: autorizacaoSchema });
export const transferirItemSchema = z.object({ clientId, comandaDestinoId: id, motivo });
export const observacaoSchema = z.object({ clientId, observacao: texto(140) });
export const enviarSchema = z.object({ clientId, itemIds: z.array(id).min(1).max(200) });

// ── Pedido ──────────────────────────────────────────────────────────────────
export const descontoSchema = z.object({
  clientId,
  tipo: z.enum(["PERCENTUAL", "VALOR"]).nullable(),
  valor: valor.optional(),
  motivo,
  ...comAutorizacao,
}).refine((d) => d.tipo === null || d.valor !== undefined, { message: "informe o valor do desconto", path: ["valor"] })
  .refine((d) => d.tipo !== "PERCENTUAL" || Number(d.valor) <= 100, { message: "percentual acima de 100", path: ["valor"] });

export const taxaSchema = z.object({ clientId, removida: z.boolean(), motivo, ...comAutorizacao });
export const acrescimoSchema = z.object({ clientId, valor, motivo });
export const consumidorSchema = z.object({ clientId, documento: z.string().max(20).nullable() });
export const cancelarPedidoSchema = z.object({ clientId, motivo, autorizacao: autorizacaoSchema });
export const fecharPedidoSchema = z.object({ clientId });

export const preContaSchema = z.object({
  clientId,
  pessoas: z.coerce.number().int().min(1).max(99).optional(),
});

// ── Pagamento ───────────────────────────────────────────────────────────────
export const pagamentoSchema = z.object({
  clientId,
  forma: z.enum(FORMAS),
  valor: valorPositivo,
  bandeira: texto(30).optional(),
  autorizacao: texto(30).optional(),
  nsu: texto(30).optional(),
  pagadorRotulo: texto(40).optional(),
});

export const estornarPagamentoSchema = z.object({ clientId, motivo, autorizacao: autorizacaoSchema });

// ── Supervisão ──────────────────────────────────────────────────────────────
const senhaDoPdv = z.string().regex(/^\d{6}$/, "a senha do PDV tem 6 dígitos");
export const senhaSchema = z.object({ senha: senhaDoPdv });
export const trocarSenhaSchema = z.object({ atual: senhaDoPdv, nova: senhaDoPdv });
export const gerirSenhaSchema = z.object({ acao: z.enum(["liberar", "bloquear", "zerar"]), motivo });
export const revogarAparelhoSchema = z.object({ motivo });
export const parearSchema = z.object({ codigo: z.string().trim().min(8).max(12), nome: texto(40).optional() });
export const identificarSchema = z.object({ operadorId: id, senha: z.string().max(6) });

// ── Cadastros ───────────────────────────────────────────────────────────────
export const produtoSchema = z.object({
  codigo: texto(20).refine((v) => /^[A-Za-z0-9._-]{1,20}$/.test(v), "código inválido (letras, números, . _ -)"),
  nome: texto(120).refine((v) => v.length >= 2, "informe o nome"),
  categoriaId: id,
  tipo: z.enum(["UNITARIO", "POR_PESSOA", "FAIXA_HORARIO", "PESO"]).default("UNITARIO"),
  dishId: id.nullable().optional(),
  productId: id.nullable().optional(),
  precoBase: valor,
  ativo: z.boolean().default(true),
  atalho: texto(10).nullable().optional(),
}).refine((p) => !(p.dishId && p.productId), { message: "aponte para uma ficha OU um insumo, não os dois", path: ["productId"] });

export const mesaSchema = z.object({
  numero: z.number().int().min(1).max(9999),
  nome: texto(40).nullable().optional(),
  capacidade: z.number().int().min(1).max(99).nullable().optional(),
  ativa: z.boolean().default(true),
});

export const modificadorSchema = z.object({
  produtoId: id.nullable().optional(),
  categoriaId: id.nullable().optional(),
  descricao: texto(60).refine((v) => v.length >= 2, "informe a descrição"),
  precoAdicional: valor.default("0"),
  ativo: z.boolean().default(true),
}).refine((m) => Boolean(m.produtoId) !== Boolean(m.categoriaId), { message: "vincule a um produto OU a uma categoria", path: ["produtoId"] });

export const tabelaPrecoSchema = z.object({
  nome: texto(60).refine((v) => v.length >= 2, "informe o nome"),
  diasSemana: z.array(z.number().int().min(0).max(6)).min(1, "escolha ao menos um dia").max(7),
  horaInicio: hora,
  horaFim: hora,
  ativa: z.boolean().default(true),
  itens: z.array(z.object({ produtoId: id, preco: valor })).max(500)
    .refine((l) => new Set(l.map((i) => i.produtoId)).size === l.length, "produto repetido na tabela"),
});

export const terminalSchema = z.object({
  nome: texto(40).refine((v) => v.length >= 2, "informe o nome"),
  tipo: z.enum(["CAIXA", "GARCOM"]),
  ativo: z.boolean().default(true),
  modo: z.enum(["PESSOAL", "COMPARTILHADO"]).default("PESSOAL"),
  janelaSegundos: z.number().int().min(30).max(900).default(90),
  pontoCaixaId: id.nullish(),
});

export const pontoCaixaSchema = z.object({
  nome: texto(40).refine((v) => v.length >= 2, "informe o nome"),
  ativo: z.boolean().default(true),
});

export const configuracaoSchema = z.object({
  taxaServicoPercentual: valor.refine((v) => Number(v) <= 100, "percentual acima de 100"),
  descontoMaximoSemSupervisor: valor,
  vendaPorPesoAtiva: z.boolean(),
  modoCaixa: z.enum(["FIXO", "POR_PESSOA"]).optional(),
});

export const vazioSchema = z.object({}).passthrough().transform(() => ({}));
export const pessoasSchema = z.object({ clientId, pessoas: z.number().int().min(1).max(99) });
export const pedirContaSchema = z.object({ clientId });
export const encerrarSessaoSchema = z.object({ motivo: motivo.optional() });
