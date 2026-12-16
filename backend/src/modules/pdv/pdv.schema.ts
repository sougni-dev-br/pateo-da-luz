// Entradas do PDV. Toda escrita leva `clientId` (UUID gerado no cliente): reenviar não duplica.
import type { PdvEventoTipo } from "@prisma/client";
import { z } from "zod";

import { CODIGOS_BANDEIRA, FORMAS_COM_CARTAO, FORMAS_NA_MAQUININHA } from "../fiscal/bandeiras.js";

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

export const confirmarTurnoSchema = z.object({ observacao: texto(300).optional() });

export const movimentoSchema = z.object({
  clientId,
  tipo: z.enum(["SANGRIA", "SUPRIMENTO"]),
  valor: valorPositivo,
  motivo,
  caixaId: id.optional(),
  ...comAutorizacao,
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
  /** Número da comanda que o cliente carrega. Sem mesa e sem cartão é balcão. */
  cartao: z.number().int().min(1).max(9999).optional(),
  // Sem valor padrão aqui: é a ausência que diz que ninguém informou.
  pessoas: z.number().int().min(1).max(99).optional(),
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
    posicao: z.number().int().min(1).max(99).optional(),
  ficha: z.number().int().min(1).max(9999).optional(),
  })).min(1, "nenhum item").max(50, "itens demais de uma vez"),
});

/** Motivo padronizado (`motivoId`) com complemento opcional, ou o texto livre. */
const comMotivo = { motivo: texto(200).optional(), motivoId: id.optional() };
const temMotivo = (d: { motivo?: string; motivoId?: string }) => Boolean(d.motivoId) || (d.motivo?.length ?? 0) >= 3;
const FALTA_O_MOTIVO = { message: "informe o motivo", path: ["motivo"] };

export const cancelarItemSchema = z.object({ clientId, ...comMotivo, autorizacao: autorizacaoSchema }).refine(temMotivo, FALTA_O_MOTIVO);
export const cortesiaSchema = z.object({ clientId, cortesia: z.boolean(), ...comMotivo, autorizacao: autorizacaoSchema.optional() })
  .refine((d) => !d.cortesia || temMotivo(d), FALTA_O_MOTIVO);
export const esgotadoSchema = z.object({ esgotado: z.boolean() });
export const motivoPadraoSchema = z.object({
  tipo: z.enum(["CANCELAMENTO", "DESCONTO", "CORTESIA", "CORRECAO_PAGAMENTO"]),
  nome: texto(60).refine((v) => v.length >= 3, "informe o nome"),
  ativo: z.boolean().default(true),
});
export const transferirItemSchema = z.object({ clientId, comandaDestinoId: id, motivo });
export const observacaoSchema = z.object({ clientId, observacao: texto(140) });
export const enviarSchema = z.object({ clientId, itemIds: z.array(id).min(1).max(200) });

// ── Pedido ──────────────────────────────────────────────────────────────────
export const descontoSchema = z.object({
  clientId,
  tipo: z.enum(["PERCENTUAL", "VALOR"]).nullable(),
  valor: valor.optional(),
  ...comMotivo,
  ...comAutorizacao,
}).refine(temMotivo, FALTA_O_MOTIVO).refine((d) => d.tipo === null || d.valor !== undefined, { message: "informe o valor do desconto", path: ["valor"] })
  .refine((d) => d.tipo !== "PERCENTUAL" || Number(d.valor) <= 100, { message: "percentual acima de 100", path: ["valor"] });

export const taxaSchema = z.object({ clientId, removida: z.boolean(), motivo, ...comAutorizacao });
export const acrescimoSchema = z.object({ clientId, valor, motivo });
export const consumidorSchema = z.object({ clientId, documento: z.string().max(20).nullable() });
export const cancelarPedidoSchema = z.object({ clientId, ...comMotivo, autorizacao: autorizacaoSchema }).refine(temMotivo, FALTA_O_MOTIVO);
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
  /** tBand da NFC-e, escolhido da lista (só crédito e débito). */
  bandeiraCodigo: z.enum(CODIGOS_BANDEIRA).optional(),
  /** Credenciadora do cartão; sem ela, vale a marcada como padrão. */
  credenciadoraId: id.optional(),
  /** Aparelho em que passou (cartão e vale); com um só cadastrado, o servidor o assume. */
  maquininhaId: id.optional(),
  /** Obrigatória na forma "outro": vai na nota como a descrição do meio de pagamento. */
  descricaoOutro: texto(60).optional(),
  autorizacao: texto(30).optional(),
  nsu: texto(30).optional(),
  pagadorRotulo: texto(40).optional(),
  /** Conta dividida: a parte que este pagamento quita. */
  parteId: id.optional(),
}).superRefine((d, ctx) => {
  if (!FORMAS_COM_CARTAO.has(d.forma) && (d.bandeiraCodigo || d.credenciadoraId)) {
    ctx.addIssue({ code: "custom", path: ["bandeiraCodigo"], message: "bandeira e credenciadora só valem para crédito e débito" });
  }
  if (!FORMAS_NA_MAQUININHA.has(d.forma) && d.maquininhaId) {
    ctx.addIssue({ code: "custom", path: ["maquininhaId"], message: "maquininha só vale para cartão e vale" });
  }
  if (d.forma === "OUTRO" && (d.descricaoOutro ?? "").length < 2) {
    ctx.addIssue({ code: "custom", path: ["descricaoOutro"], message: "descreva a forma de pagamento" });
  }
  if (d.forma !== "OUTRO" && d.descricaoOutro) {
    ctx.addIssue({ code: "custom", path: ["descricaoOutro"], message: "a descrição só vale para a forma outro" });
  }
});

export const estornarPagamentoSchema = z.object({ clientId, motivo, autorizacao: autorizacaoSchema });
/** Conta já fechada: como o pagamento deveria ter sido registrado. `autorizacao` é a do supervisor; a do cartão é `codigoAutorizacao`. */
export const corrigirPagamentoSchema = z.object({
  clientId,
  forma: z.enum(FORMAS),
  bandeiraCodigo: z.enum(CODIGOS_BANDEIRA).optional(),
  credenciadoraId: id.optional(),
  maquininhaId: id.optional(),
  descricaoOutro: texto(60).optional(),
  codigoAutorizacao: texto(30).optional(),
  nsu: texto(30).optional(),
  ...comMotivo,
  autorizacao: autorizacaoSchema,
}).refine(temMotivo, FALTA_O_MOTIVO).superRefine((d, ctx) => {
  if (d.forma === "OUTRO" && (d.descricaoOutro ?? "").length < 2) {
    ctx.addIssue({ code: "custom", path: ["descricaoOutro"], message: "descreva a forma de pagamento" });
  }
  if (!FORMAS_COM_CARTAO.has(d.forma) && (d.bandeiraCodigo || d.credenciadoraId)) {
    ctx.addIssue({ code: "custom", path: ["bandeiraCodigo"], message: "bandeira e credenciadora só valem para crédito e débito" });
  }
  if (!FORMAS_NA_MAQUININHA.has(d.forma) && d.maquininhaId) {
    ctx.addIssue({ code: "custom", path: ["maquininhaId"], message: "maquininha só vale para cartão e vale" });
  }
});

// ── Conta dividida ──────────────────────────────────────────────────────────
/** 2 a 20 partes (D-CD-6); o mínimo de R$ 1,00 de produtos por parte é conferido no serviço. */
const partes = z.number().int().min(2, "divida em pelo menos 2 partes").max(20, "divida em no máximo 20 partes");
export const dividirSchema = z.object({ clientId, pessoas: partes });
/** Refazer a divisão do que falta pode deixar uma parte só (os outros já pagaram e foram embora). */
export const redividirSchema = z.object({ clientId, pessoas: z.number().int().min(1).max(20), motivo, autorizacao: autorizacaoSchema });
export const desfazerDivisaoSchema = z.object({ clientId });
export const fecharParteSchema = z.object({ clientId });

// ── Supervisão ──────────────────────────────────────────────────────────────
const senhaDoPdv = z.string().regex(/^\d{6}$/, "a senha do PDV tem 6 dígitos");
export const senhaSchema = z.object({ senha: senhaDoPdv });
export const trocarSenhaSchema = z.object({ atual: senhaDoPdv, nova: senhaDoPdv });
export const gerirSenhaSchema = z.object({ acao: z.enum(["liberar", "bloquear", "zerar"]), motivo });
export const revogarAparelhoSchema = z.object({ motivo });
export const parearSchema = z.object({ codigo: z.string().trim().min(8).max(12), nome: texto(40).optional() });
export const identificarSchema = z.object({ operadorId: id, senha: z.string().max(6) });
/** O código vem como o gestor mostrou ("ABCD-EFGH"); a senha nova passa pela regra de senha fraca no serviço. */
export const usarCodigoSenhaSchema = z.object({ pessoaId: id, codigo: z.string().trim().min(8).max(12), senha: senhaDoPdv });

// ── Cadastros ───────────────────────────────────────────────────────────────
/** Sem código: o banco dá o próximo número da sequência e ele não muda mais. */
export const produtoSchema = z.object({
  nome: texto(120).refine((v) => v.length >= 2, "informe o nome"),
  categoriaId: id,
  tipo: z.enum(["UNITARIO", "POR_PESSOA", "FAIXA_HORARIO", "PESO"]).default("UNITARIO"),
  dishId: id.nullable().optional(),
  productId: id.nullable().optional(),
  precoBase: valor,
  ativo: z.boolean().default(true),
  // Só número é o código do produto (automático): o atalho precisa ter letra, para a busca não confundir os dois.
  atalho: texto(10).refine((v) => v === "" || /[^0-9]/.test(v), "o atalho precisa ter letra: só número é o código do produto").nullable().optional(),
  producaoAtiva: z.boolean().default(false),
  ambienteProducaoId: id.nullable().optional(),
}).refine((p) => !(p.dishId && p.productId), { message: "aponte para uma ficha OU um insumo, não os dois", path: ["productId"] })
  .refine((p) => !p.producaoAtiva || p.ambienteProducaoId, { message: "escolha o ambiente de produção", path: ["ambienteProducaoId"] });

/** Ambiente de produção (Cozinha, Bar…) e a térmica de rede dele. */
export const ambienteSchema = z.object({
  nome: texto(40).refine((v) => v.length >= 2, "informe o nome"),
  impressoraHost: texto(15).nullable().optional(),
  impressoraPorta: z.number().int().min(9100, "Porta das térmicas: 9100 a 9109.").max(9109, "Porta das térmicas: 9100 a 9109.").default(9100),
  ativo: z.boolean().default(true),
});

/** Mesas numeradas de 1 a 999 (três dígitos): cabe salão grande, e o garçom acha a mesa pelo número. */
export const MESA_MAXIMA = 999;
const numeroDaMesa = z.number().int().min(1, `a mesa vai de 1 a ${MESA_MAXIMA}`).max(MESA_MAXIMA, `a mesa vai de 1 a ${MESA_MAXIMA}`);
const lugares = z.number().int().min(1).max(99).nullable().optional();
/** Grupo da venda. Sem código: é automático. O grupo de cima é opcional; a cor, #RRGGBB. */
export const categoriaSchema = z.object({
  nome: texto(60).refine((v) => v.length >= 2, "informe o nome"),
  ordem: z.number().int().min(0).max(9999).default(0),
  ativa: z.boolean().default(true),
  paiId: id.nullable().optional(),
  cor: z.string().trim().toUpperCase().regex(/^#[0-9A-F]{6}$/, "cor inválida").nullable().optional(),
  setor: z.enum(["BAR", "COZINHA", "OUTROS"]).nullable().optional(),
});

export const mesaSchema = z.object({
  numero: numeroDaMesa,
  nome: texto(40).nullable().optional(),
  capacidade: lugares,
  ativa: z.boolean().default(true),
});

export const loteDeMesasSchema = z.object({ de: numeroDaMesa, ate: numeroDaMesa, capacidade: lugares })
  .refine((l) => l.de <= l.ate, { message: "o número inicial não pode passar do final", path: ["ate"] });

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
  // O que a casa usa para abrir conta. Quem não manda mantém o que está gravado.
  usaMesas: z.boolean().optional(),
  usaComandas: z.boolean().optional(),
  usaBalcao: z.boolean().optional(),
  comandaDe: z.number().int().min(1).max(9999).optional(),
  comandaAte: z.number().int().min(1).max(9999).optional(),
  fichaNaMesa: z.enum(["NAO", "IDENTIFICA", "CONTA_PROPRIA"]).optional(),
  // Quem pode abrir o turno. Quem não manda mantém o que está gravado (o padrão é só o gestor).
  quemAbreOTurno: z.enum(["GESTOR", "ATENDENTE", "ATENDENTE_CONFIRMA"]).optional(),
  quemFechaOCaixa: z.enum(["SEPARADO", "ABRIU_FECHA", "ABRIU_FECHA_E_CONFERE"]).optional(),
  sangriaAtiva: z.boolean().optional(),
  senhaNaSangria: z.enum(["NUNCA", "ACIMA_DO_VALOR", "SEMPRE"]).optional(),
  sangriaSemSenhaAte: valor.optional(),
});

/** Preferências da pessoa: manda só o que mudou. */
export const preferenciasSchema = z.object({
  mostrarMesasLivres: z.boolean().optional(),
  permanecerNaMesa: z.boolean().optional(),
  exibirPosicaoNaMesa: z.boolean().optional(),
}).strict();

export const vazioSchema = z.object({}).passthrough().transform(() => ({}));
export const pessoasSchema = z.object({ clientId, pessoas: z.number().int().min(1).max(99) });
export const pedirContaSchema = z.object({ clientId });
export const refazerContaSchema = z.object({ clientId });
export const encerrarSessaoSchema = z.object({ motivo: motivo.optional() });

// ── Resumo e rastreabilidade (Fase 1B, PR d) ────────────────────────────────
export const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dia inválido (AAAA-MM-DD)")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "dia inválido");

/** Período de no máximo um ano (366 dias, contando os dois). */
const CAMPOS_DO_PERIODO = {
  de: dia.optional(), ate: dia.optional(), turno: z.enum(["1", "2"]).transform(Number).optional(), tipo: z.enum(["MESA", "COMANDA", "BALCAO"]).optional(),
};
const periodoValido = ({ de, ate }: { de?: string; ate?: string }) => {
  if (!de) return !ate;
  const dias = (Date.parse(ate ?? de) - Date.parse(de)) / 86_400_000;
  return dias >= 0 && dias < 366;
};
const PERIODO_INVALIDO = "Escolha um período de até um ano, com o fim depois do começo.";
export const filtroDoPainelSchema = z.object(CAMPOS_DO_PERIODO).refine(periodoValido, PERIODO_INVALIDO);

const limite = z.coerce.number().int().min(1).max(10_000).optional();
export const filtroDePagamentosSchema = z.object({
  ...CAMPOS_DO_PERIODO, limite, busca: z.string().max(40).optional(),
  forma: z.enum(["DINHEIRO", "CREDITO", "DEBITO", "VALE_ALIMENTACAO", "VALE_REFEICAO", "PIX_ESTATICO", "OUTRO"]).optional(),
}).refine(periodoValido, PERIODO_INVALIDO);
export const filtroDeCancelamentosSchema = z.object({
  ...CAMPOS_DO_PERIODO, limite, acao: z.enum(["ANTES", "PERDA", "CONTA", "DESCONTO", "CORTESIA", "TAXA", "ESTORNO"]).optional(),
}).refine(periodoValido, PERIODO_INVALIDO);

/** WhatsApp: só dígitos, com DDI 55. Aceita "(11) 98888-7777" e completa o 55. */
const telefone = z.string().transform((v) => v.replace(/\D/g, "")).transform((v) => (v.length === 10 || v.length === 11 ? `55${v}` : v))
  .refine((v) => /^55\d{10,11}$/.test(v), "telefone inválido: DDD e número, como (11) 98888-7777");

export const destinatarioSchema = z.discriminatedUnion("canal", [
  z.object({ canal: z.literal("WHATSAPP"), destino: telefone }),
  z.object({ canal: z.literal("AVISO"), destino: id }),
]).and(z.object({
  nome: texto(60).refine((v) => v.length >= 2, "informe o nome"),
  recebeTurno: z.boolean().default(true),
  recebeDia: z.boolean().default(true),
  ativo: z.boolean().default(true),
})).refine((d) => d.recebeTurno || d.recebeDia, "escolha ao menos um resumo: do turno ou do dia");

export const limiteAlertaSchema = z.object({ limiteAlertaDiferenca: valor });

const TIPOS_DE_EVENTO = [
  "CONTA_ABERTA", "ITEM_LANCADO", "OBSERVACAO", "PESSOAS", "ENVIO_PRODUCAO", "PRE_CONTA", "CONTA_PEDIDA", "TRANSFERENCIA_ITEM",
  "TRANSFERENCIA_MESA", "JUNCAO", "DESCONTO", "CORTESIA", "ACRESCIMO", "TAXA_SERVICO", "CONSUMIDOR", "CANCELAMENTO_ITEM", "CANCELAMENTO_PEDIDO",
  "PAGAMENTO", "ESTORNO_PAGAMENTO", "CORRECAO_PAGAMENTO", "CONTA_FECHADA", "TURNO_ABERTO", "TURNO_FECHADO", "SANGRIA", "SUPRIMENTO", "SESSAO_ABERTA",
  "SESSAO_ENCERRADA", "PAREAMENTO_GERADO", "PAREAMENTO_FALHOU", "APARELHO_PAREADO", "APARELHO_REVOGADO", "IDENTIFICACAO",
  "IDENTIFICACAO_ENCERRADA", "SENHA_DEFINIDA", "SENHA_FALHOU", "SENHA_BLOQUEADA", "SENHA_LIBERADA", "SENHA_ZERADA", "CAIXA_ABERTO",
  "CAIXA_ENTREGUE", "CAIXA_CONFERIDO", "VENDAS_ENCERRADAS", "DIA_ANTERIOR_LIBERADO", "RESUMO_ENVIADO",
] as const satisfies readonly PdvEventoTipo[];

const opcional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

export const cuponsSchema = z.object({ dia });

export const filtroTrilhaSchema = z.object({
  dia: opcional(dia), turnoId: opcional(id), caixaId: opcional(id), operadorId: opcional(id), terminalId: opcional(id), pedidoId: opcional(id),
  tipo: opcional(z.enum(TIPOS_DE_EVENTO)),
});
export const paginaTrilhaSchema = filtroTrilhaSchema.extend({
  cursor: opcional(id),
  limite: z.coerce.number().int().min(1).max(200).default(100),
});

// ── Pessoas e papéis (A1, PR d) ──────────────────────────────────────────────
const acoesSchema = z.object({
  view: z.boolean(), create: z.boolean(), edit: z.boolean(), delete: z.boolean(), approve: z.boolean(), admin: z.boolean(),
}).strict();
const nomeDePessoa = texto(80);

export const novaPessoaSchema = z.object({
  clientId, nome: nomeDePessoa, papelId: id.nullable().optional(), usuarioErpId: id.nullable().optional(),
}).strict();

/** `ajustes`: por chave, as ações (ajuste individual; tudo falso bloqueia) ou null (tira o ajuste e vale o papel). */
export const alterarPessoaSchema = z.object({
  clientId,
  nome: nomeDePessoa.refine((v) => v.length > 0, "informe o nome").optional(),
  papelId: id.nullable().optional(),
  ajustes: z.object({
    pdv: acoesSchema.nullable().optional(), "pdv-turno": acoesSchema.nullable().optional(), "pdv-supervisao": acoesSchema.nullable().optional(),
    "pdv-cadastros": acoesSchema.nullable().optional(), "pdv-fiscal": acoesSchema.nullable().optional(),
    "pdv-relatorios": acoesSchema.nullable().optional(),
  }).strict().optional(),
}).strict();

export const desligarPessoaSchema = z.object({ clientId, motivo }).strict();
