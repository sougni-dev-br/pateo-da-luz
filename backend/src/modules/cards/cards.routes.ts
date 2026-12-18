import { Router } from "express";
import { assertPeriodWritableForDate } from "../cmv-real/cmv-real.service.js";
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { parseDecimalInput } from "../../shared/utils/parse-decimal.js";
import { parseDate } from "../../shared/utils/parse-date.js";
import { createSimplePdf } from "../../shared/utils/simple-pdf.js";
import { auditLog, requestIp, requireAdmin, requireRole } from "../security/security-utils.js";
import {
  createCardStatementPurchase,
  ensureCardSupplier,
  getCardStatementPeriod,
  getNextPurchaseNumber,
  linhasForaDoDre,
  comprasComEstornoLancado,
  competenciaDepois,
  periodoDaCompetencia,
  reabrirSeDivergir,
  recalcularEReabrir,
  reconstruirLinhasDaCompra,
  syncCardStatementItemForPurchase
} from "./cards.service.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { divergenciasDeExtrato, subtotaisPorFinal } from "./finais-da-fatura.js";
import { validarFinais, type FinalEntrada } from "./cadastro-do-cartao.js";
import { resumirAlteracao, type CartaoSnapshot } from "./historico-do-cartao.js";
import { safeErrorMessage } from "../../shared/http-error.js";

export const cardsRouter = Router();

type CreditCardStatementStatus = "OPEN" | "CHECKED" | "CLOSED" | "PAID" | "CANCELLED";

function wrapAsync<T extends (...args: any[]) => any>(handler: T) {
  return (request: Parameters<T>[0], response: Parameters<T>[1], next: Parameters<T>[2]) =>
    Promise.resolve(handler(request, response, next)).catch(next);
}

for (const method of ["get", "post", "patch", "put", "delete"] as const) {
  const original = (cardsRouter as any)[method].bind(cardsRouter);
  (cardsRouter as any)[method] = (path: string, ...handlers: Array<(...args: any[]) => any>) =>
    original(path, ...handlers.map((handler) => wrapAsync(handler)));
}

function asText(value: unknown) {
  const text = String(value ?? "").trim();
  return text || null;
}

// Mesmo defeito encontrado no modulo de Estoque: Number("1.234,56") e NaN e o
// guarda devolvia 0. Aqui o zero cai na validacao de valor obrigatorio e vira o
// erro "Descricao e valor sao obrigatorios" — falha alto, mas culpando o campo
// errado: o valor foi informado, so nao foi lido.
function asNumber(value: unknown) {
  return parseDecimalInput(value) ?? 0;
}

function localDate(value: unknown) {
  return parseDate(value) ?? new Date(String(value ?? ""));
}

function formatDateValue(value: unknown) {
  if (!value) return "-";
  return new Date(String(value)).toLocaleDateString("pt-BR");
}

function formatCurrency(value: unknown) {
  return Number(value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

async function cardStatementDetail(id: string) {
  const statement = await prisma.creditCardStatement.findUnique({
    where: { id },
    include: {
      creditCard: { include: { finais: { orderBy: { createdAt: "asc" } } } },
      finalTotals: true,
      adjustments: { orderBy: { createdAt: "asc" } },
      items: {
        include: {
          purchase: { include: { supplier: true, _count: { select: { items: true } } } },
          purchaseItem: { include: { product: true } },
          smallExpenseType: true
        },
        orderBy: { createdAt: "asc" }
      }
    }
  });
  if (!statement) return null;
  return statement;
}

const STATUS_DE_FATURA_FECHADA = ["CLOSED", "PAID"];
const JUSTIFICATIVA_MINIMA = 10;
const STATUS_EDITAVEIS: CreditCardStatementStatus[] = ["OPEN", "CHECKED"];

class RecusaDeFechamento extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

// Transicoes de status que a tela faz pela rota de status. Fechar, pagar e reabrir tem rota propria
// (geram ou cancelam o titulo e aplicam as travas do fechamento).
function transicaoPermitida(atual: string, novo: string, temTitulo: boolean): boolean {
  if (atual === novo) return true;
  if ((atual === "OPEN" && novo === "CHECKED") || (atual === "CHECKED" && novo === "OPEN")) return true;
  if ((atual === "OPEN" || atual === "CHECKED") && novo === "CANCELLED") return !temTitulo;
  if (atual === "CANCELLED" && novo === "OPEN") return true;
  return false;
}
const MAX_LINHAS_POR_LOTE = 1000;
const LIMITE_DO_TOTAL_DO_EXTRATO = 9_999_999_999;

function listaDeIds(valor: unknown): string[] {
  return Array.isArray(valor) ? [...new Set<string>(valor.map((id: unknown) => String(id)).filter(Boolean))] : [];
}

function diaDoMes(valor: unknown): number | null {
  const n = Number(valor);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
}

// Toda porta que deixa a fatura fechada ou paga passa por aqui: o titulo dela
// nao entra no DRE, entao cada linha precisa de compra ativa com itens.
function recusouLinhaForaDoDre(
  linhas: Parameters<typeof linhasForaDoDre>[0],
  response: { status: (code: number) => { json: (body: unknown) => void } },
  comEstorno: ReadonlySet<string> = new Set()
) {
  const fora = linhasForaDoDre(linhas, comEstorno);
  if (fora.length === 0) return false;
  const lista = fora
    .map((linha) => `${linha.description} (R$ ${linha.value.toFixed(2).replace(".", ",")})`)
    .join("; ");
  response.status(422).json({
    message: `A fatura tem ${fora.length} linha(s) sem compra ativa com itens: ${lista}. Lance cada gasto como compra no cartao, com os itens — a linha entra na fatura sozinha — e apague a linha avulsa com o botao Excluir no detalhe da fatura. Sem isso o gasto sai do caixa e nao aparece no DRE.`,
    linhasForaDoDre: fora
  });
  return true;
}

type DetalheParaConferencia = {
  items: Array<{ cardFinalId?: string | null; value: Prisma.Decimal | number | string }>;
  adjustments?: Array<{ cardFinalId?: string | null; amount: Prisma.Decimal | number | string }>;
  creditCard?: { finais?: Array<{ id: string; label: string; last4Digits: string; kind: string; isActive: boolean }> };
  finalTotals?: Array<{ cardFinalId: string; statedAmount: Prisma.Decimal | number | string }>;
};

// A fatura so e conferida quando o total de cada final bate com o que o extrato
// do banco traz (quando o Eli informou esse total). Sem total informado, a
// regra e a de sempre: o Fechamento Mensal so olha status e divergencia de item.
function recusouExtratoDivergente(
  detalhe: DetalheParaConferencia,
  response: { status: (code: number) => { json: (body: unknown) => void } }
) {
  const declarados = detalhe.finalTotals ?? [];
  if (declarados.length === 0) return false;
  const finais = detalhe.creditCard?.finais ?? [];
  const subtotais = subtotaisPorFinal(
    [
      ...detalhe.items.map((item) => ({ cardFinalId: item.cardFinalId ?? null, value: item.value })),
      ...(detalhe.adjustments ?? []).map((ajuste) => ({ cardFinalId: ajuste.cardFinalId ?? null, value: ajuste.amount }))
    ],
    finais
  );
  const divergentes = divergenciasDeExtrato(subtotais, declarados);
  if (divergentes.length === 0) return false;
  const reais = (valor: number) => `R$ ${valor.toFixed(2).replace(".", ",")}`;
  const idsDivergentes = new Set(divergentes.map((d) => d.cardFinalId));
  const comCredito = (detalhe.adjustments ?? []).some((ajuste) => ajuste.cardFinalId && idsDivergentes.has(ajuste.cardFinalId));
  const lista = divergentes
    .map((d) => {
      const final = finais.find((f) => f.id === d.cardFinalId);
      const nome = final ? `${final.label} (final ${final.last4Digits})` : "cartao removido";
      return `${nome}: extrato ${reais(d.declarado)}, lancado ${reais(d.calculado)}`;
    })
    .join("; ");
  response.status(422).json({
    message: `O total de um cartao da fatura nao bate com o extrato — ${lista}. Classifique os itens sem cartao definido (inclusive os de cartao inativo: reative o cartao no cadastro para reclassificar) ou corrija o total informado.${comCredito ? " Ha credito/estorno lancado nesse cartao: se o extrato dele nao inclui o credito, mova o credito para \"Fatura toda\" na secao Creditos e estornos." : ""}`,
    divergenciasPorCartao: divergentes
  });
  return true;
}

cardsRouter.get("/", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const search = request.query.search ? String(request.query.search) : undefined;
  const where: Prisma.CreditCardWhereInput = search
    ? {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { bankName: { contains: search, mode: "insensitive" } },
          { last4Digits: { contains: search, mode: "insensitive" } }
        ]
      }
    : {};

  const cards = await prisma.creditCard.findMany({
    where,
    include: {
      _count: { select: { statements: true, purchases: true } },
      finais: { orderBy: { createdAt: "asc" } }
    },
    orderBy: [{ isActive: "desc" }, { name: "asc" }]
  });

  response.json(cards);
});

const COM_FINAIS = { finais: { orderBy: { createdAt: "asc" as const } } };

async function gravarFinais(tx: Prisma.TransactionClient, cardId: string, finais: FinalEntrada[]) {
  for (const final of finais) {
    const dados = { label: final.label, last4Digits: final.last4Digits, kind: final.kind, isActive: final.isActive };
    if (final.id) await tx.creditCardFinal.update({ where: { id: final.id }, data: dados });
    else await tx.creditCardFinal.create({ data: { creditCardId: cardId, ...dados } });
  }
}

// Cadastro da conta junto com os cartoes dela (fisico e virtuais): tudo numa transacao, com o
// antes e o depois no log. Sem "finais" no corpo, segue o comportamento antigo (so a conta).
cardsRouter.post("/", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const name = String(request.body.name ?? "").trim();
  const bankName = String(request.body.bankName ?? "").trim();
  const closingDay = diaDoMes(request.body.closingDay ?? 1);
  const dueDay = diaDoMes(request.body.dueDay ?? 1);
  if (closingDay === null || dueDay === null) {
    response.status(400).json({ message: "Os dias de fechamento e de vencimento devem ser numeros inteiros de 1 a 31." });
    return;
  }
  if (name.length > 120 || bankName.length > 120) {
    response.status(400).json({ message: "Nome e banco aceitam ate 120 caracteres." });
    return;
  }

  let finais: FinalEntrada[] | null = null;
  if (request.body.finais !== undefined) {
    const validacao = validarFinais(request.body.finais);
    if ("erro" in validacao) {
      response.status(400).json({ message: validacao.erro });
      return;
    }
    finais = validacao.finais;
  }

  const fisicoAtivo = finais?.find((final) => final.kind === "PHYSICAL" && final.isActive);
  const last4Digits = fisicoAtivo?.last4Digits ?? String(request.body.last4Digits ?? "").trim();
  if (!name || !bankName || !last4Digits) {
    response.status(400).json({ message: "Nome, banco e os 4 ultimos digitos do cartao fisico sao obrigatorios." });
    return;
  }

  const id = request.body.id ? String(request.body.id) : null;
  // Cartao novo nao tem cartoes anteriores: um id de final no corpo seria de OUTRA conta.
  if (!id && finais?.some((final) => final.id)) {
    response.status(400).json({ message: "Cadastro novo nao aceita cartoes ja existentes." });
    return;
  }
  const previous = id ? await prisma.creditCard.findUnique({ where: { id }, include: COM_FINAIS }) : null;
  if (id && !previous) {
    response.status(404).json({ message: "Cartao nao encontrado." });
    return;
  }
  if (finais && previous) {
    const dessaConta = new Set(previous.finais.map((final) => final.id));
    if (finais.some((final) => final.id && !dessaConta.has(final.id))) {
      response.status(400).json({ message: "Um dos cartoes informados nao pertence a esta conta." });
      return;
    }
  }

  const dadosDaConta = {
    name,
    bankName,
    last4Digits,
    closingDay,
    dueDay,
    notes: request.body.notes || null,
    isActive: request.body.isActive ?? true
  };

  let card;
  try {
    card = await prisma.$transaction(async (tx) => {
      const salvo = id
        ? await tx.creditCard.update({ where: { id }, data: dadosDaConta })
        : await tx.creditCard.create({ data: { id: crypto.randomUUID(), ...dadosDaConta } });
      if (finais) await gravarFinais(tx, salvo.id, finais);
      return tx.creditCard.findUnique({ where: { id: salvo.id }, include: COM_FINAIS });
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      response.status(409).json({ message: "Ja existe um cartao com esse final nesta conta (pode estar inativo: reative-o em vez de cadastrar de novo)." });
      return;
    }
    throw error;
  }
  if (!card) {
    response.status(500).json({ message: "Nao foi possivel salvar o cartao." });
    return;
  }

  await auditLog({
    userId: user.id,
    action: id ? "UPDATE_CREDIT_CARD" : "CREATE_CREDIT_CARD",
    entity: "CreditCard",
    entityId: card.id,
    previousValue: previous,
    newValue: card,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.status(id ? 200 : 201).json(card);
});

// Historico de alteracoes do cadastro (conta e cartoes dela), lido do log de auditoria.
cardsRouter.get("/:id/historico", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const finais = await prisma.creditCardFinal.findMany({ where: { creditCardId: request.params.id }, select: { id: true } });
  const registros = await prisma.auditLog.findMany({
    where: {
      OR: [
        { entity: "CreditCard", entityId: request.params.id },
        ...(finais.length > 0 ? [{ entity: "CreditCardFinal", entityId: { in: finais.map((final) => final.id) } }] : [])
      ]
    },
    orderBy: { createdAt: "desc" },
    take: 50
  });
  const usuarios = await prisma.user.findMany({
    where: { id: { in: [...new Set(registros.map((registro) => registro.userId).filter((id): id is string => Boolean(id)))] } },
    select: { id: true, name: true }
  });
  const nomes = new Map(usuarios.map((usuario) => [usuario.id, usuario.name]));

  response.json(
    registros.map((registro) => {
      const antes = registro.previousValue as CartaoSnapshot | null;
      const depois = registro.newValue as CartaoSnapshot | null;
      const resumo = registro.entity === "CreditCardFinal"
        ? resumirAlteracao(
            { finais: antes ? [antes as never] : [] },
            { finais: depois ? [depois as never] : [] }
          )
        : resumirAlteracao(antes, depois);
      return {
        id: registro.id,
        createdAt: registro.createdAt,
        usuario: registro.userId ? nomes.get(registro.userId) ?? "Usuário removido" : "Sistema",
        resumo: resumo.length > 0 ? resumo : ["Salvo sem alterações"]
      };
    })
  );
});

// Sugestao para o lancamento da compra: o cartao (fisico/virtual) que a ultima compra
// classificada nesse fornecedor usou. So sugere; quem decide e o usuario.
cardsRouter.get("/:id/final-sugerido", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const supplierName = String(request.query.supplierName ?? "").trim();
  if (!supplierName) {
    response.json({ cardFinalId: null });
    return;
  }
  const ultimo = await prisma.creditCardStatementItem.findFirst({
    where: {
      cardFinalId: { not: null },
      supplierName: { equals: supplierName, mode: "insensitive" },
      statement: { creditCardId: request.params.id },
      cardFinal: { isActive: true }
    },
    orderBy: [{ itemDate: "desc" }, { createdAt: "desc" }],
    select: { cardFinalId: true }
  });
  response.json({ cardFinalId: ultimo?.cardFinalId ?? null });
});

const KINDS_DE_FINAL = ["PHYSICAL", "VIRTUAL"];

cardsRouter.post("/:id/finais", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const card = await prisma.creditCard.findUnique({ where: { id: request.params.id } });
  if (!card) {
    response.status(404).json({ message: "Cartao nao encontrado." });
    return;
  }

  const label = String(request.body.label ?? "").trim();
  const last4Digits = String(request.body.last4Digits ?? "").trim();
  const kind = String(request.body.kind ?? "PHYSICAL").toUpperCase();
  if (!label || !/^\d{4}$/.test(last4Digits) || !KINDS_DE_FINAL.includes(kind)) {
    response.status(400).json({ message: "Informe o nome, os 4 ultimos digitos (so numeros) e o tipo (fisico ou virtual) do cartao." });
    return;
  }

  const id = request.body.id ? String(request.body.id) : null;
  const anterior = id ? await prisma.creditCardFinal.findFirst({ where: { id, creditCardId: card.id } }) : null;
  if (id && !anterior) {
    response.status(404).json({ message: "Cartao nao encontrado nesta conta." });
    return;
  }
  const repetido = await prisma.creditCardFinal.findFirst({
    where: { creditCardId: card.id, last4Digits, ...(id ? { NOT: { id } } : {}) }
  });
  if (repetido) {
    response.status(409).json({ message: "Ja existe um cartao com esse final nesta conta (pode estar inativo: reative-o em vez de cadastrar de novo)." });
    return;
  }
  const ativo = request.body.isActive === undefined ? true : Boolean(request.body.isActive);
  if (kind === "PHYSICAL" && ativo) {
    const outrosFisicos = await prisma.creditCardFinal.count({
      where: { creditCardId: card.id, kind: "PHYSICAL", isActive: true, ...(id ? { NOT: { id } } : {}) }
    });
    if (outrosFisicos > 0) {
      response.status(409).json({ message: "A conta so pode ter um cartao fisico ativo; os demais devem ser virtuais." });
      return;
    }
  }

  const final = id
    ? await prisma.creditCardFinal.update({
        where: { id },
        data: { label, last4Digits, kind, isActive: ativo }
      })
    : await prisma.creditCardFinal.create({
        data: { creditCardId: card.id, label, last4Digits, kind, isActive: ativo }
      });

  await auditLog({
    userId: user.id,
    action: id ? "UPDATE_CREDIT_CARD_FINAL" : "CREATE_CREDIT_CARD_FINAL",
    entity: "CreditCardFinal",
    entityId: final.id,
    previousValue: anterior,
    newValue: final,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.status(id ? 200 : 201).json(final);
});

cardsRouter.patch("/:id/status", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const previous = await prisma.creditCard.findUnique({ where: { id: request.params.id } });
  if (!previous) {
    response.status(404).json({ message: "Cartao nao encontrado." });
    return;
  }
  const card = await prisma.creditCard.update({
    where: { id: request.params.id },
    data: { isActive: Boolean(request.body.isActive) }
  });
  await auditLog({
    userId: user.id,
    action: card.isActive ? "REACTIVATE_CREDIT_CARD" : "INACTIVATE_CREDIT_CARD",
    entity: "CreditCard",
    entityId: card.id,
    previousValue: previous,
    newValue: card,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json(card);
});

cardsRouter.get("/statements", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const creditCardId = request.query.creditCardId ? String(request.query.creditCardId) : undefined;
  const status = request.query.status ? String(request.query.status).toUpperCase() : undefined;
  const startDate = request.query.startDate ? localDate(request.query.startDate) : null;
  const endDate = request.query.endDate ? localDate(request.query.endDate) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);

  const where: Prisma.CreditCardStatementWhereInput = {
    ...(creditCardId ? { creditCardId } : {}),
    ...(status ? { status: status as CreditCardStatementStatus } : {}),
    ...((startDate || endDate)
      ? {
          closingDate: {
            ...(startDate ? { gte: startDate } : {}),
            ...(endDate ? { lte: endDate } : {})
          }
        }
      : {})
  };

  const statements = await prisma.creditCardStatement.findMany({
    where,
    include: {
      creditCard: { include: { finais: { orderBy: { createdAt: "asc" } } } },
      _count: { select: { items: true } }
    },
    orderBy: [{ closingDate: "desc" }, { createdAt: "desc" }]
  });

  // Quantas linhas de cada fatura ainda estao sem cartao definido.
  const semFinal = await prisma.creditCardStatementItem.groupBy({
    by: ["statementId"],
    where: { statementId: { in: statements.map((s) => s.id) }, cardFinalId: null },
    _count: { _all: true }
  });
  const semFinalPorFatura = new Map(semFinal.map((g) => [g.statementId, g._count._all]));
  const conferidos = await prisma.creditCardStatementItem.groupBy({
    by: ["statementId"],
    where: { statementId: { in: statements.map((s) => s.id) }, checked: true },
    _count: { _all: true }
  });
  const conferidosPorFatura = new Map(conferidos.map((g) => [g.statementId, g._count._all]));

  response.json(
    statements.map((statement) => ({
      ...statement,
      itensSemCartao: semFinalPorFatura.get(statement.id) ?? 0,
      itensConferidos: conferidosPorFatura.get(statement.id) ?? 0
    }))
  );
});

cardsRouter.get("/statements/:id", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const statement = await cardStatementDetail(request.params.id);
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }

  const subtotaisPorCartao = subtotaisPorFinal(
    [
      ...statement.items.map((item) => ({ cardFinalId: item.cardFinalId, value: item.value })),
      ...statement.adjustments.map((ajuste) => ({ cardFinalId: ajuste.cardFinalId, value: ajuste.amount }))
    ],
    statement.creditCard.finais
  );
  const emCentavos = (valor: { toString(): string } | number) => Math.round(Number(valor.toString()) * 100);
  const totalDosItens = statement.items.reduce((soma, item) => soma + emCentavos(item.value), 0) / 100;
  const totalDosAjustes = statement.adjustments.reduce((soma, ajuste) => soma + emCentavos(ajuste.amount), 0) / 100;
  response.json({
    ...statement,
    totalDosItens,
    totalDosAjustes,
    subtotaisPorCartao,
    divergenciasPorCartao: divergenciasDeExtrato(subtotaisPorCartao, statement.finalTotals)
  });
});

cardsRouter.post("/statements", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const creditCardId = asText(request.body.creditCardId);
  const name = asText(request.body.name);
  const competenceYear = Number(request.body.competenceYear);
  const competenceMonth = Number(request.body.competenceMonth);
  if (!creditCardId || !Number.isFinite(competenceYear) || !Number.isFinite(competenceMonth)) {
    response.status(400).json({ message: "Cartao e competencia sao obrigatorios." });
    return;
  }

  const card = await prisma.creditCard.findUnique({ where: { id: creditCardId } });
  if (!card) {
    response.status(404).json({ message: "Cartao nao encontrado." });
    return;
  }

  const closingDateInput = parseDate(request.body.closingDate);
  const closingDate = closingDateInput ?? getCardStatementPeriod(card, new Date(competenceYear, competenceMonth - 1, 1)).closingDate;
  const dueDateInput = parseDate(request.body.dueDate);
  const dueDate = dueDateInput ?? getCardStatementPeriod(card, closingDate).dueDate;
  const id = request.body.id ? String(request.body.id) : crypto.randomUUID();
  // Esta rota e so de cadastro: o status muda pelas rotas proprias (conferir, fechar, reabrir,
  // pagar), que aplicam o bloqueio por extrato e a regra de linha fora do DRE.
  if (request.body.id) {
    const atual = await prisma.creditCardStatement.findUnique({ where: { id } });
    if (!atual) {
      response.status(404).json({ message: "Fatura nao encontrada." });
      return;
    }
    if (!STATUS_EDITAVEIS.includes(atual.status)) {
      response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser alterada. Reabra a fatura antes." });
      return;
    }
    const mudouDeCartao = atual.creditCardId !== creditCardId;
    if (mudouDeCartao) {
      const [itens, ajustes, totais] = await Promise.all([
        prisma.creditCardStatementItem.count({ where: { statementId: id } }),
        prisma.creditCardStatementAdjustment.count({ where: { statementId: id } }),
        prisma.creditCardStatementFinalTotal.count({ where: { statementId: id } })
      ]);
      if (itens + ajustes + totais > 0) {
        response.status(409).json({ message: "Uma fatura que ja tem lancamentos, creditos ou totais do extrato nao pode trocar de cartao." });
        return;
      }
    }
  }
  const statement = request.body.id
    ? await prisma.creditCardStatement.update({
        where: { id },
        data: {
          creditCardId,
          name: name || null,
          competenceYear,
          competenceMonth,
          closingDate,
          dueDate,
          notes: request.body.notes || null
        }
      })
    : await prisma.creditCardStatement.create({
        data: {
          id,
          creditCardId,
          name: name || null,
          competenceYear,
          competenceMonth,
          closingDate,
          dueDate,
          notes: request.body.notes || null,
          status: "OPEN"
        }
      });

  await auditLog({
    userId: user.id,
    action: request.body.id ? "UPDATE_CREDIT_CARD_STATEMENT" : "CREATE_CREDIT_CARD_STATEMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    newValue: statement,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.status(request.body.id ? 200 : 201).json(statement);
});

cardsRouter.patch("/statements/:id/status", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const status = String(request.body.status ?? "").toUpperCase();
  if (!["OPEN", "CHECKED", "CLOSED", "PAID", "CANCELLED"].includes(status)) {
    response.status(400).json({ message: "Status invalido." });
    return;
  }

  const previous = await cardStatementDetail(request.params.id);
  if (!previous) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!transicaoPermitida(previous.status, status, Boolean(previous.generatedPurchaseId))) {
    response.status(409).json({ message: "Esta troca de situacao nao e permitida por aqui. Para fechar, pagar ou reabrir a fatura use as acoes proprias." });
    return;
  }
  if (status === "CHECKED" && recusouExtratoDivergente(previous, response)) return;
  // Cancelar uma fatura com linhas ou creditos esconderia compras e estornos que continuam valendo.
  if (status === "CANCELLED" && previous.status !== "CANCELLED" && ((previous.items?.length ?? 0) > 0 || (previous.adjustments?.length ?? 0) > 0)) {
    response.status(409).json({ message: "Esta fatura tem compras ou creditos lancados. Passe-os para outra fatura (ou remova) antes de cancelar." });
    return;
  }

  const statement = await prisma.$transaction(async (tx) => {
    const atualizada = await tx.creditCardStatement.update({
      where: { id: request.params.id },
      data: { status: status as CreditCardStatementStatus }
    });
    // Fatura reativada: o total precisa refletir o que ela tem agora.
    if (previous.status === "CANCELLED" && status === "OPEN") await recalcularEReabrir(tx, [atualizada.id]);
    return atualizada;
  });
  await auditLog({
    userId: user.id,
    action: "UPDATE_CREDIT_CARD_STATEMENT_STATUS",
    entity: "CreditCardStatement",
    entityId: statement.id,
    previousValue: previous,
    newValue: statement,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json(statement);
});

cardsRouter.post("/statements/:id/items", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (["CLOSED", "PAID", "CANCELLED"].includes(statement.status)) {
    response.status(400).json({ message: "Fatura fechada nao pode receber itens novos." });
    return;
  }

  const purchaseId = asText(request.body.purchaseId);
  const purchaseItemId = asText(request.body.purchaseItemId);
  const description = String(request.body.description ?? "").trim();
  const supplierName = String(request.body.supplierName ?? "").trim();
  const value = asNumber(request.body.value);
  if (!description || value <= 0) {
    response.status(400).json({ message: "Descricao e valor sao obrigatorios." });
    return;
  }
  // Linha sem compra nao chega ao DRE (o titulo da fatura fica fora dele).
  if (!purchaseId) {
    response.status(422).json({
      message: "A fatura so recebe linhas de compras. Lance o gasto (anuidade, juros, tarifa) como compra paga no cartao, com o item — a linha entra na fatura sozinha."
    });
    return;
  }

  // A compra precisa existir, estar ativa e ser deste cartao: senao a fatura soma uma linha que
  // o DRE nao reconhece ou que pertence a outro cartao.
  const compra = await prisma.purchase.findUnique({ where: { id: purchaseId }, select: { status: true, creditCardId: true } });
  if (!compra) {
    response.status(404).json({ message: "Compra nao encontrada." });
    return;
  }
  if (compra.status === "CANCELLED") {
    response.status(409).json({ message: "Compra cancelada nao entra em fatura." });
    return;
  }
  if (compra.creditCardId !== statement.creditCardId) {
    response.status(400).json({ message: "Esta compra nao foi paga neste cartao." });
    return;
  }
  if (value > LIMITE_DO_AJUSTE) {
    response.status(400).json({ message: "Valor acima do limite aceito." });
    return;
  }

  // deleteMany + create + recalculo do total sao uma operacao so. Com o purchaseId
  // preenchido o deleteMany REMOVE o item anterior daquela compra: se o create
  // falhasse depois, a compra sumia da fatura e o total ficava menor que a soma real
  // — e a fatura passaria a divergir do extrato do cartao sem nada indicar o porque.
  const item = await prisma.$transaction(async (tx) => {
    if (purchaseId) {
      await tx.creditCardStatementItem.deleteMany({ where: { statementId: statement.id, purchaseId } });
    }

    const criado = await tx.creditCardStatementItem.create({
      data: {
        id: crypto.randomUUID(),
        statementId: statement.id,
        purchaseId: purchaseId || null,
        purchaseItemId: purchaseItemId || null,
        itemDate: request.body.itemDate ? localDate(request.body.itemDate) : null,
        description,
        supplierName: supplierName || null,
        value: new Prisma.Decimal(value),
        installment: request.body.installment == null ? null : Number(request.body.installment),
        totalInstallments: request.body.totalInstallments == null ? null : Number(request.body.totalInstallments),
        categoryName: asText(request.body.categoryName),
        smallExpenseTypeId: asText(request.body.smallExpenseTypeId),
        responsibleName: asText(request.body.responsibleName),
        checked: Boolean(request.body.checked),
        hasDivergence: Boolean(request.body.hasDivergence),
        notes: asText(request.body.notes)
      }
    });

    // Total pela soma real e, se a fatura estava conferida e deixou de bater com o extrato, volta para Aberta.
    await recalcularEReabrir(tx, [statement.id]);

    return criado;
  });

  await auditLog({
    userId: user.id,
    action: "ADD_CREDIT_CARD_STATEMENT_ITEM",
    entity: "CreditCardStatementItem",
    entityId: item.id,
    newValue: item,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.status(201).json(item);
});

// Saida para a linha avulsa (lancada a mao antes de a fatura exigir compra):
// sem ela, a fatura nunca mais fecharia. Linha de compra nao sai por aqui — ela
// acompanha a compra (editar, cancelar ou realocar).
cardsRouter.delete("/statements/:id/items/:itemId", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const [statement, item] = await Promise.all([
    prisma.creditCardStatement.findUnique({ where: { id: request.params.id } }),
    prisma.creditCardStatementItem.findUnique({ where: { id: request.params.itemId } })
  ]);
  if (!statement || !item || item.statementId !== statement.id) {
    response.status(404).json({ message: "Linha da fatura nao encontrada." });
    return;
  }
  if (!["OPEN", "CHECKED"].includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ter linhas apagadas. Reabra a fatura antes." });
    return;
  }
  if (item.purchaseId) {
    response.status(422).json({ message: "Esta linha veio de uma compra: ela sai editando, cancelando ou realocando a compra." });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.creditCardStatementItem.delete({ where: { id: item.id } });
    const [totalRow] = await tx.$queryRaw<Array<{ total: Prisma.Decimal | number | string | null }>>`
      SELECT COALESCE(SUM("value"), 0) + COALESCE((SELECT SUM("amount") FROM "CreditCardStatementAdjustment" WHERE "statementId" = ${statement.id}), 0) AS "total"
      FROM "CreditCardStatementItem"
      WHERE "statementId" = ${statement.id}
    `;
    await tx.creditCardStatement.update({
      where: { id: statement.id },
      data: { totalAmount: new Prisma.Decimal(Number(totalRow?.total ?? 0)) }
    });
  });

  await auditLog({
    userId: user.id,
    action: "DELETE_CREDIT_CARD_STATEMENT_ITEM",
    entity: "CreditCardStatementItem",
    entityId: item.id,
    previousValue: item,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true });
});

// Classificar a linha como fisico/virtual nao muda valor, competencia nem DRE:
// so diz em qual cartao da conta o gasto aconteceu. Por isso nao passa pela
// trava de periodo; so a fatura ja fechada recusa (reabra para ajustar).
cardsRouter.post("/statements/:id/items-final", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const itemIds = listaDeIds(request.body.itemIds);
  const cardFinalId = asText(request.body.cardFinalId);
  if (itemIds.length === 0) {
    response.status(400).json({ message: "Selecione ao menos uma linha da fatura." });
    return;
  }
  if (itemIds.length > MAX_LINHAS_POR_LOTE) {
    response.status(400).json({ message: `Selecione no maximo ${MAX_LINHAS_POR_LOTE} linhas por vez.` });
    return;
  }

  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!["OPEN", "CHECKED"].includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser reclassificada. Reabra a fatura antes." });
    return;
  }

  if (cardFinalId) {
    const final = await prisma.creditCardFinal.findUnique({ where: { id: cardFinalId } });
    if (!final || final.creditCardId !== statement.creditCardId) {
      response.status(400).json({ message: "Esse cartao nao pertence a conta desta fatura." });
      return;
    }
    if (!final.isActive) {
      response.status(400).json({ message: "Esse cartao esta inativo." });
      return;
    }
  }

  const existentes = await prisma.creditCardStatementItem.findMany({
    where: { statementId: statement.id, id: { in: itemIds } },
    select: { id: true }
  });
  if (existentes.length !== itemIds.length) {
    response.status(404).json({ message: "Alguma linha selecionada nao pertence a esta fatura." });
    return;
  }

  const atualizados = await prisma.$transaction(async (tx) => {
    const resultado = await tx.creditCardStatementItem.updateMany({
      where: { statementId: statement.id, id: { in: itemIds } },
      data: { cardFinalId }
    });
    return resultado.count;
  });

  // Conferida contra o extrato e reclassificada depois: se algum total informado
  // deixou de bater, a fatura volta a Aberta em vez de seguir "conferida" errada.
  const reabertaPorDivergencia = statement.status === "CHECKED"
    ? await reabrirSeDivergir(prisma as unknown as Prisma.TransactionClient, statement.id)
    : false;

  await auditLog({
    userId: user.id,
    action: "SET_CREDIT_CARD_STATEMENT_ITEMS_FINAL",
    entity: "CreditCardStatement",
    entityId: statement.id,
    newValue: { itemIds, cardFinalId, reabertaPorDivergencia },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ atualizados, reabertaPorDivergencia });
});

// Conferencia em lote (conciliacao com o extrato colado): so marca o "conferido"
// das linhas; a divergencia continua sendo decidida linha a linha.
cardsRouter.post("/statements/:id/items-check", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const itemIds = listaDeIds(request.body.itemIds);
  if (itemIds.length === 0) {
    response.status(400).json({ message: "Selecione ao menos uma linha da fatura." });
    return;
  }
  if (itemIds.length > MAX_LINHAS_POR_LOTE) {
    response.status(400).json({ message: `Selecione no maximo ${MAX_LINHAS_POR_LOTE} linhas por vez.` });
    return;
  }
  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!["OPEN", "CHECKED"].includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser conferida. Reabra a fatura antes." });
    return;
  }
  const existentes = await prisma.creditCardStatementItem.findMany({
    where: { statementId: statement.id, id: { in: itemIds } },
    select: { id: true }
  });
  if (existentes.length !== itemIds.length) {
    response.status(404).json({ message: "Alguma linha selecionada nao pertence a esta fatura." });
    return;
  }

  const checked = Boolean(request.body.checked);
  const atualizados = await prisma.$transaction(async (tx) => {
    const resultado = await tx.creditCardStatementItem.updateMany({
      where: { statementId: statement.id, id: { in: itemIds } },
      data: { checked }
    });
    return resultado.count;
  });

  await auditLog({
    userId: user.id,
    action: "CHECK_CREDIT_CARD_STATEMENT_ITEMS_BATCH",
    entity: "CreditCardStatement",
    entityId: statement.id,
    newValue: { itemIds, checked },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ atualizados });
});

const TIPOS_DE_AJUSTE = ["ESTORNO", "COBRANCA_ESTORNADA"] as const;
const LIMITE_DO_AJUSTE = 9_999_999;

// Credito/estorno que o banco lanca na fatura e nao e compra do ERP. So muda o total da fatura (e o
// valor a pagar) e o subtotal do cartao: nao entra no DRE nem no CMV.
cardsRouter.post("/statements/:id/adjustments", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!STATUS_EDITAVEIS.includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao recebe lancamentos. Reabra a fatura antes." });
    return;
  }

  const tipo = String(request.body.tipo ?? "").toUpperCase() as (typeof TIPOS_DE_AJUSTE)[number];
  const description = String(request.body.description ?? "").trim();
  const valor = parseDecimalInput(request.body.valor);
  if (!TIPOS_DE_AJUSTE.includes(tipo)) {
    response.status(400).json({ message: "Escolha o tipo: estorno/credito ou cobranca ja estornada." });
    return;
  }
  if (!description || description.length > 200) {
    response.status(400).json({ message: "Informe a descricao (ate 200 caracteres)." });
    return;
  }
  const centavos = valor === null ? 0 : Math.round(valor * 100);
  if (valor === null || centavos < 1 || valor > LIMITE_DO_AJUSTE) {
    response.status(400).json({ message: "Informe um valor de pelo menos 1 centavo." });
    return;
  }
  const dataDoAjuste = request.body.adjustmentDate ? parseDate(request.body.adjustmentDate) : null;
  if (request.body.adjustmentDate && !dataDoAjuste) {
    response.status(400).json({ message: "Data invalida." });
    return;
  }

  const cardFinalId = asText(request.body.cardFinalId);
  if (cardFinalId) {
    const final = await prisma.creditCardFinal.findUnique({ where: { id: cardFinalId } });
    if (!final || final.creditCardId !== statement.creditCardId) {
      response.status(400).json({ message: "Esse cartao nao pertence a conta desta fatura." });
      return;
    }
    if (!final.isActive) {
      response.status(400).json({ message: "Esse cartao esta inativo." });
      return;
    }
  }

  const assinado = (tipo === "ESTORNO" ? -centavos : centavos) / 100;
  const ajuste = await prisma.$transaction(async (tx) => {
    const criado = await tx.creditCardStatementAdjustment.create({
      data: {
        statementId: statement.id,
        cardFinalId,
        kind: tipo,
        description,
        amount: new Prisma.Decimal(assinado),
        adjustmentDate: dataDoAjuste,
        notes: asText(request.body.notes),
        createdByUserId: user.id
      }
    });
    await recalcularEReabrir(tx, [statement.id]);
    return criado;
  });

  await auditLog({
    userId: user.id,
    action: "CREATE_CREDIT_CARD_STATEMENT_ADJUSTMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    newValue: { adjustmentId: ajuste.id, tipo, description, amount: assinado, cardFinalId },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.status(201).json(ajuste);
});

// Troca o cartao de um credito ja lancado (ou o devolve para "fatura toda"): o subtotal do cartao muda.
cardsRouter.patch("/statements/:id/adjustments/:adjustmentId", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const ajuste = await prisma.creditCardStatementAdjustment.findUnique({ where: { id: request.params.adjustmentId } });
  if (!ajuste || ajuste.statementId !== request.params.id) {
    response.status(404).json({ message: "Lancamento nao encontrado nesta fatura." });
    return;
  }
  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement || !STATUS_EDITAVEIS.includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser alterada. Reabra a fatura antes." });
    return;
  }
  if (!("cardFinalId" in (request.body ?? {}))) {
    response.status(400).json({ message: "Informe o cartao (ou vazio para a fatura toda)." });
    return;
  }
  const cardFinalId = asText(request.body.cardFinalId);
  if (cardFinalId) {
    const final = await prisma.creditCardFinal.findUnique({ where: { id: cardFinalId } });
    if (!final || final.creditCardId !== statement.creditCardId) {
      response.status(400).json({ message: "Esse cartao nao pertence a conta desta fatura." });
      return;
    }
    if (!final.isActive) {
      response.status(400).json({ message: "Esse cartao esta inativo." });
      return;
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.creditCardStatementAdjustment.update({ where: { id: ajuste.id }, data: { cardFinalId } });
    await recalcularEReabrir(tx, [statement.id]);
  });

  await auditLog({
    userId: user.id,
    action: "UPDATE_CREDIT_CARD_STATEMENT_ADJUSTMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    previousValue: { adjustmentId: ajuste.id, cardFinalId: ajuste.cardFinalId },
    newValue: { adjustmentId: ajuste.id, cardFinalId },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true, cardFinalId });
});

// Passa um credito/estorno para outra fatura aberta do mesmo cartao (por padrao, a proxima): sem isto
// um credito maior que as compras trava o fechamento, e apagar o credito perde o estorno.
cardsRouter.post("/statements/:id/adjustments/:adjustmentId/move", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const ajuste = await prisma.creditCardStatementAdjustment.findUnique({ where: { id: request.params.adjustmentId } });
  if (!ajuste || ajuste.statementId !== request.params.id) {
    response.status(404).json({ message: "Lancamento nao encontrado nesta fatura." });
    return;
  }
  const origem = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!origem || !STATUS_EDITAVEIS.includes(origem.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser alterada. Reabra a fatura antes." });
    return;
  }

  const alvoId = asText(request.body?.targetStatementId);
  const destino = alvoId
    ? await prisma.creditCardStatement.findUnique({ where: { id: alvoId } })
    : await prisma.creditCardStatement.findFirst({
        where: {
          creditCardId: origem.creditCardId,
          status: { in: STATUS_EDITAVEIS },
          OR: [
            { competenceYear: { gt: origem.competenceYear } },
            { competenceYear: origem.competenceYear, competenceMonth: { gt: origem.competenceMonth } }
          ]
        },
        orderBy: [{ competenceYear: "asc" }, { competenceMonth: "asc" }]
      });
  if (!destino) {
    response.status(409).json({ message: "Nao ha fatura aberta seguinte neste cartao. Crie a fatura de destino e tente de novo." });
    return;
  }
  if (destino.id === origem.id || destino.creditCardId !== origem.creditCardId) {
    response.status(400).json({ message: "Escolha outra fatura aberta do mesmo cartao." });
    return;
  }
  if (!STATUS_EDITAVEIS.includes(destino.status)) {
    response.status(409).json({ message: "A fatura de destino esta fechada, paga ou cancelada." });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.creditCardStatementAdjustment.update({ where: { id: ajuste.id }, data: { statementId: destino.id } });
    await recalcularEReabrir(tx, [origem.id, destino.id]);
  });

  await auditLog({
    userId: user.id,
    action: "MOVE_CREDIT_CARD_STATEMENT_ADJUSTMENT",
    entity: "CreditCardStatement",
    entityId: origem.id,
    previousValue: { adjustmentId: ajuste.id, statementId: origem.id },
    newValue: { adjustmentId: ajuste.id, statementId: destino.id },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true, statementId: destino.id });
});

cardsRouter.delete("/statements/:id/adjustments/:adjustmentId", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const ajuste = await prisma.creditCardStatementAdjustment.findUnique({ where: { id: request.params.adjustmentId } });
  if (!ajuste || ajuste.statementId !== request.params.id) {
    response.status(404).json({ message: "Lancamento nao encontrado nesta fatura." });
    return;
  }
  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement || !STATUS_EDITAVEIS.includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser alterada. Reabra a fatura antes." });
    return;
  }

  const removidos = await prisma.$transaction(async (tx) => {
    const resultado = await tx.creditCardStatementAdjustment.deleteMany({ where: { id: ajuste.id } });
    if (resultado.count > 0) await recalcularEReabrir(tx, [statement.id]);
    return resultado.count;
  });
  if (removidos === 0) {
    response.status(404).json({ message: "Lancamento nao encontrado nesta fatura." });
    return;
  }

  await auditLog({
    userId: user.id,
    action: "DELETE_CREDIT_CARD_STATEMENT_ADJUSTMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    previousValue: ajuste,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true });
});

// Total da fatura como o banco informa: so para conferir com a soma dos itens e dos creditos.
cardsRouter.put("/statements/:id/extract-total", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!STATUS_EDITAVEIS.includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser alterada. Reabra a fatura antes." });
    return;
  }
  const bruto = request.body.valor;
  const vazio = bruto === null || bruto === undefined || String(bruto).trim() === "";
  const valor = vazio ? null : parseDecimalInput(bruto);
  if (!vazio && (valor === null || valor < 0 || valor > LIMITE_DO_TOTAL_DO_EXTRATO)) {
    response.status(400).json({ message: "Total da fatura invalido." });
    return;
  }
  await prisma.creditCardStatement.update({
    where: { id: statement.id },
    data: { statedTotalAmount: valor === null ? null : new Prisma.Decimal(valor) }
  });
  await auditLog({
    userId: user.id,
    action: "SET_CREDIT_CARD_STATEMENT_EXTRACT_TOTAL",
    entity: "CreditCardStatement",
    entityId: statement.id,
    newValue: { statedTotalAmount: valor },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true, statedTotalAmount: valor });
});

cardsRouter.put("/statements/:id/final-totals/:finalId", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!STATUS_EDITAVEIS.includes(statement.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ter o total do extrato alterado. Reabra a fatura antes." });
    return;
  }
  const final = await prisma.creditCardFinal.findUnique({ where: { id: request.params.finalId } });
  if (!final || final.creditCardId !== statement.creditCardId) {
    response.status(400).json({ message: "Esse cartao nao pertence a conta desta fatura." });
    return;
  }

  const bruto = request.body.statedAmount;
  const vazio = bruto === null || bruto === undefined || String(bruto).trim() === "";
  const where = { statementId: statement.id, cardFinalId: final.id };
  if (vazio) {
    await prisma.creditCardStatementFinalTotal.deleteMany({ where });
    await auditLog({
      userId: user.id,
      action: "CLEAR_CREDIT_CARD_STATEMENT_FINAL_TOTAL",
      entity: "CreditCardStatement",
      entityId: statement.id,
      newValue: { cardFinalId: final.id, statedAmount: null },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.json({ ok: true, statedAmount: null });
    return;
  }

  const valor = parseDecimalInput(bruto);
  if (valor === null || valor < 0 || valor > LIMITE_DO_TOTAL_DO_EXTRATO) {
    response.status(400).json({ message: "Total do extrato invalido." });
    return;
  }
  await prisma.$transaction(async (tx) => {
    await tx.creditCardStatementFinalTotal.upsert({
      where: { statementId_cardFinalId: { statementId: statement.id, cardFinalId: final.id } },
      create: { ...where, statedAmount: new Prisma.Decimal(valor) },
      update: { statedAmount: new Prisma.Decimal(valor) }
    });
    if (statement.status === "CHECKED") await reabrirSeDivergir(tx, statement.id);
  });
  await auditLog({
    userId: user.id,
    action: "SET_CREDIT_CARD_STATEMENT_FINAL_TOTAL",
    entity: "CreditCardStatement",
    entityId: statement.id,
    newValue: { cardFinalId: final.id, statedAmount: valor },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true, statedAmount: valor });
});

cardsRouter.patch("/statements/:id/items/:itemId", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const previous = await prisma.creditCardStatementItem.findUnique({ where: { id: request.params.itemId } });
  if (!previous) {
    response.status(404).json({ message: "Item nao encontrado." });
    return;
  }
  const currentStatement = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!currentStatement || ["CLOSED", "PAID", "CANCELLED"].includes(currentStatement.status)) {
    response.status(400).json({ message: "Fatura fechada nao pode ser alterada." });
    return;
  }
  if (previous.statementId !== currentStatement.id) {
    response.status(404).json({ message: "Item nao encontrado nesta fatura." });
    return;
  }

  const item = await prisma.creditCardStatementItem.update({
    where: { id: request.params.itemId },
    data: {
      checked: request.body.checked ?? previous.checked,
      hasDivergence: request.body.hasDivergence ?? previous.hasDivergence,
      notes: request.body.notes === undefined ? previous.notes : asText(request.body.notes),
      responsibleName: request.body.responsibleName === undefined ? previous.responsibleName : asText(request.body.responsibleName),
      categoryName: request.body.categoryName === undefined ? previous.categoryName : asText(request.body.categoryName)
    }
  });

  await auditLog({
    userId: user.id,
    action: "UPDATE_CREDIT_CARD_STATEMENT_ITEM",
    entity: "CreditCardStatementItem",
    entityId: item.id,
    previousValue: previous,
    newValue: item,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json(item);
});

cardsRouter.patch("/statements/:id/items/:itemId/check", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const previous = await prisma.creditCardStatementItem.findUnique({ where: { id: request.params.itemId } });
  if (!previous || previous.statementId !== request.params.id) {
    response.status(404).json({ message: "Item nao encontrado nesta fatura." });
    return;
  }
  const faturaDoItem = await prisma.creditCardStatement.findUnique({ where: { id: request.params.id } });
  if (!faturaDoItem || !STATUS_EDITAVEIS.includes(faturaDoItem.status)) {
    response.status(409).json({ message: "Fatura fechada, paga ou cancelada nao pode ser conferida. Reabra a fatura antes." });
    return;
  }

  const item = await prisma.creditCardStatementItem.update({
    where: { id: request.params.itemId },
    data: {
      checked: Boolean(request.body.checked),
      hasDivergence: Boolean(request.body.hasDivergence ?? previous.hasDivergence),
      notes: request.body.notes === undefined ? previous.notes : asText(request.body.notes)
    }
  });

  await auditLog({
    userId: user.id,
    action: item.hasDivergence ? "REGISTER_CREDIT_CARD_STATEMENT_DIVERGENCE" : "CHECK_CREDIT_CARD_STATEMENT_ITEM",
    entity: "CreditCardStatementItem",
    entityId: item.id,
    previousValue: previous,
    newValue: item,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json(item);
});

// A compra entrou na fatura errada (o banco a lancou so no mes seguinte): todas as parcelas andam
// juntas, cada uma para a fatura `meses` meses a frente da que esta. Cria a fatura que faltar.
// Compra em 12x mexe em 12 linhas e ~13 faturas (lock + soma + total cada): passa dos 5 s padrão do Prisma.
const PRAZO_TRANSACAO_MOVER_PARCELAS = { maxWait: 15000, timeout: 60000 };

cardsRouter.post("/purchases/:purchaseId/shift-installments", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const meses = Number(request.body.meses ?? 1);
  const reason = String(request.body.reason ?? "").trim();
  if (!Number.isInteger(meses) || meses === 0 || Math.abs(meses) > 3) {
    response.status(400).json({ message: "Informe de 1 a 3 meses, para frente ou para trás." });
    return;
  }
  if (reason.length < 5) {
    response.status(400).json({ message: "Motivo e obrigatorio (minimo 5 caracteres)." });
    return;
  }

  const purchaseId = request.params.purchaseId;
  const linhas = await prisma.creditCardStatementItem.findMany({
    where: { purchaseId },
    include: { statement: { include: { creditCard: true } } },
    orderBy: [{ installment: "asc" }, { createdAt: "asc" }]
  });
  if (linhas.length === 0) {
    response.status(404).json({ message: "Esta compra nao tem lancamentos em fatura de cartao." });
    return;
  }

  const editavel = (status: string) => (STATUS_EDITAVEIS as string[]).includes(status);
  if (linhas.some((linha) => !editavel(linha.statement.status))) {
    response.status(409).json({ message: "Alguma parcela esta em fatura fechada, paga ou cancelada. Reabra a fatura antes de mover a compra." });
    return;
  }

  // Destino de cada linha, achado antes de gravar para recusar tudo ou nada.
  type Destino = { ano: number; mes: number; cardId: string; existente: { id: string; status: string } | null };
  const destinos = new Map<string, Destino>();
  for (const linha of linhas) {
    const { ano, mes } = competenciaDepois(linha.statement.competenceYear, linha.statement.competenceMonth, meses);
    const chave = `${linha.statement.creditCardId}:${ano}:${mes}`;
    if (destinos.has(chave)) continue;
    const existente = await prisma.creditCardStatement.findFirst({
      where: { creditCardId: linha.statement.creditCardId, competenceYear: ano, competenceMonth: mes },
      orderBy: { createdAt: "asc" }
    });
    if (existente && !editavel(existente.status)) {
      response.status(409).json({ message: `A fatura de ${String(mes).padStart(2, "0")}/${ano} esta fechada, paga ou cancelada. Reabra a fatura antes de mover a compra.` });
      return;
    }
    destinos.set(chave, { ano, mes, cardId: linha.statement.creditCardId, existente: existente ? { id: existente.id, status: existente.status } : null });
  }

  const origens = new Set(linhas.map((linha) => linha.statementId));
  const afetadas = new Set<string>(origens);
  try {
  await prisma.$transaction(async (tx) => {
    const idsDestino = new Map<string, string>();
    for (const [chave, destino] of destinos) {
      if (destino.existente) {
        idsDestino.set(chave, destino.existente.id);
        continue;
      }
      const cartao = linhas.find((linha) => linha.statement.creditCardId === destino.cardId)!.statement.creditCard;
      const periodo = periodoDaCompetencia(cartao, destino.ano, destino.mes);
      const criada = await tx.creditCardStatement.create({
        data: {
          id: crypto.randomUUID(),
          creditCardId: destino.cardId,
          competenceYear: destino.ano,
          competenceMonth: destino.mes,
          closingDate: periodo.closingDate,
          dueDate: periodo.dueDate,
          status: "OPEN",
          name: `Fatura ${cartao.name} ${String(destino.mes).padStart(2, "0")}/${destino.ano}`
        }
      });
      idsDestino.set(chave, criada.id);
    }
    for (const linha of linhas) {
      const { ano, mes } = competenciaDepois(linha.statement.competenceYear, linha.statement.competenceMonth, meses);
      const destinoId = idsDestino.get(`${linha.statement.creditCardId}:${ano}:${mes}`)!;
      await tx.creditCardStatementItem.update({ where: { id: linha.id }, data: { statementId: destinoId } });
      afetadas.add(destinoId);
    }
    // Totais das faturas mexidas; conferida que deixou de bater com o extrato volta para Aberta.
    await recalcularEReabrir(tx, afetadas);
  }, PRAZO_TRANSACAO_MOVER_PARCELAS);
  } catch (error) {
    const codigo = (error as { code?: string })?.code;
    if (codigo === "P2002") {
      response.status(409).json({ message: "Outra operacao criou a fatura de destino ao mesmo tempo. Tente de novo." });
      return;
    }
    if (codigo === "P2028") {
      response.status(503).json({ message: "A operação demorou mais que o esperado e foi desfeita; nada foi movido. Tente de novo." });
      return;
    }
    throw error;
  }

  await auditLog({
    userId: user.id,
    action: "SHIFT_CREDIT_CARD_PURCHASE_INSTALLMENTS",
    entity: "Purchase",
    entityId: purchaseId,
    newValue: { meses, reason, linhas: linhas.map((linha) => ({ id: linha.id, parcela: linha.installment, de: linha.statementId })) },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ movidas: linhas.length, meses });
});

cardsRouter.post("/statements/items/:itemId/reallocate", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const itemId = request.params.itemId;
  const targetStatementId = asText(request.body.targetStatementId);
  const reason = String(request.body.reason ?? "").trim();

  if (!targetStatementId) {
    response.status(400).json({ message: "Fatura de destino e obrigatoria." });
    return;
  }
  if (reason.length < 5) {
    response.status(400).json({ message: "Motivo e obrigatorio (minimo 5 caracteres)." });
    return;
  }

  const item = await prisma.creditCardStatementItem.findUnique({
    where: { id: itemId },
    include: { statement: true }
  });
  if (!item) {
    response.status(404).json({ message: "Item nao encontrado." });
    return;
  }

  const sourceStatement = item.statement;
  const BLOCKED_STATUSES: CreditCardStatementStatus[] = ["CLOSED", "PAID", "CANCELLED"];

  if (BLOCKED_STATUSES.includes(sourceStatement.status as CreditCardStatementStatus)) {
    response.status(400).json({ message: "Fatura de origem esta fechada, paga ou cancelada. Nao e possivel realocar." });
    return;
  }
  // Fatura reaberta continua com o titulo da vez em que foi fechada, mas esta aberta de novo (a
  // parcela do titulo foi cancelada) e refecha atualizando o valor: pode ceder e receber linhas.
  if (sourceStatement.id === targetStatementId) {
    response.status(400).json({ message: "Fatura de origem e destino sao iguais." });
    return;
  }

  const targetStatement = await prisma.creditCardStatement.findUnique({ where: { id: targetStatementId } });
  if (!targetStatement) {
    response.status(404).json({ message: "Fatura de destino nao encontrada." });
    return;
  }
  if (BLOCKED_STATUSES.includes(targetStatement.status as CreditCardStatementStatus)) {
    response.status(400).json({ message: "Fatura de destino esta fechada, paga ou cancelada." });
    return;
  }
  if (targetStatement.creditCardId !== sourceStatement.creditCardId) {
    response.status(400).json({ message: "Fatura de destino pertence a outro cartao." });
    return;
  }

  const previousItem = { ...item, statement: undefined };

  // Mover o item e recalcular os DOIS totais e uma operacao so. Em tres gravacoes
  // soltas, falhar depois de mover deixa o total de uma das faturas sem o valor do
  // item que ela ja contem: o dinheiro some do total sem sair da lista de itens.
  const updatedItem = await prisma.$transaction(async (tx) => {
    const movido = await tx.creditCardStatementItem.update({
      where: { id: itemId },
      data: { statementId: targetStatementId }
    });

    const [sourceTotalRow] = await tx.$queryRaw<Array<{ total: Prisma.Decimal | number | string | null }>>`
      SELECT COALESCE(SUM("value"), 0) + COALESCE((SELECT SUM("amount") FROM "CreditCardStatementAdjustment" WHERE "statementId" = ${sourceStatement.id}), 0) AS "total"
      FROM "CreditCardStatementItem"
      WHERE "statementId" = ${sourceStatement.id}
    `;
    await tx.creditCardStatement.update({
      where: { id: sourceStatement.id },
      data: { totalAmount: new Prisma.Decimal(Number(sourceTotalRow?.total ?? 0)) }
    });

    const [targetTotalRow] = await tx.$queryRaw<Array<{ total: Prisma.Decimal | number | string | null }>>`
      SELECT COALESCE(SUM("value"), 0) + COALESCE((SELECT SUM("amount") FROM "CreditCardStatementAdjustment" WHERE "statementId" = ${targetStatementId}), 0) AS "total"
      FROM "CreditCardStatementItem"
      WHERE "statementId" = ${targetStatementId}
    `;
    await tx.creditCardStatement.update({
      where: { id: targetStatementId },
      data: { totalAmount: new Prisma.Decimal(Number(targetTotalRow?.total ?? 0)) }
    });
    // O subtotal por cartao das duas faturas mudou: conferida que deixou de bater volta para Aberta.
    await reabrirSeDivergir(tx, sourceStatement.id);
    await reabrirSeDivergir(tx, targetStatementId);

    return movido;
  });

  await auditLog({
    userId: user.id,
    action: "REALLOCATE_CREDIT_CARD_STATEMENT_ITEM",
    entity: "CreditCardStatementItem",
    entityId: itemId,
    previousValue: {
      ...previousItem,
      sourceStatementId: sourceStatement.id,
      sourceStatementName: sourceStatement.name,
      sourceStatementCompetence: `${String(sourceStatement.competenceMonth).padStart(2, "0")}/${sourceStatement.competenceYear}`,
      reason
    },
    newValue: {
      ...updatedItem,
      targetStatementId,
      targetStatementName: targetStatement.name,
      targetStatementCompetence: `${String(targetStatement.competenceMonth).padStart(2, "0")}/${targetStatement.competenceYear}`,
      reason
    },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ item: updatedItem, reason });
});

cardsRouter.post("/statements/:id/close", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await cardStatementDetail(request.params.id);
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!STATUS_EDITAVEIS.includes(statement.status)) {
    response.status(409).json({ message: "So uma fatura aberta ou conferida pode ser fechada." });
    return;
  }

  // Fechar a fatura escreve em dois meses: cria/atualiza uma Purchase na
  // competencia do fechamento e um titulo a pagar no vencimento. Ate aqui so o
  // /pay checava a trava, entao dava para mexer num mes com CMV fechado.
  try {
    await assertPeriodWritableForDate(statement.closingDate, "Fechamento de fatura de cartao");
    await assertPeriodWritableForDate(statement.dueDate, "Fechamento de fatura de cartao (vencimento)");
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Periodo fechado.") });
    return;
  }

  if (recusouLinhaForaDoDre(statement.items, response, await comprasComEstornoLancado(prisma, statement.items))) return;
  if (recusouExtratoDivergente(statement, response)) return;

  try {
    await prisma.$transaction(async (tx) => {
      // Reserva o fechamento: so quem pegar a fatura ainda aberta/conferida segue. Dois cliques
      // (ou duas abas) nao geram dois titulos, e fatura paga ou cancelada nunca volta a fechar.
      const reserva = await tx.creditCardStatement.updateMany({
        where: { id: statement.id, status: { in: STATUS_EDITAVEIS } },
        data: { status: "CLOSED" }
      });
      if (reserva.count === 0) {
        throw new RecusaDeFechamento(409, "Esta fatura nao esta mais aberta (outra operacao pode ter acabado de fecha-la). Atualize a tela.");
      }
      // O total sai do banco, dentro da transacao: compras + creditos/estornos de agora.
      const [soma] = await tx.$queryRaw<Array<{ total: Prisma.Decimal | number | string | null }>>`
        SELECT COALESCE(SUM("value"), 0) + COALESCE((SELECT SUM("amount") FROM "CreditCardStatementAdjustment" WHERE "statementId" = ${statement.id}), 0) AS "total"
        FROM "CreditCardStatementItem"
        WHERE "statementId" = ${statement.id}
      `;
      const totalAmount = Math.round(Number(soma?.total ?? 0) * 100) / 100;
      if (totalAmount <= 0) {
        throw new RecusaDeFechamento(422, "O total da fatura (compras menos creditos e estornos) esta zerado ou negativo e nao gera titulo a pagar. Confira os lancamentos, ou deixe o credito para a proxima fatura.");
      }
      const atual = await tx.creditCardStatement.findUnique({ where: { id: statement.id }, select: { generatedPurchaseId: true } });
      const generatedPurchaseId = atual?.generatedPurchaseId ?? null;

      await tx.creditCardStatement.update({
        where: { id: statement.id },
        data: {
          totalAmount: new Prisma.Decimal(totalAmount),
          status: "CLOSED"
        }
      });

    if (!generatedPurchaseId) {
      await createCardStatementPurchase(tx, {
        statementId: statement.id,
        card: {
          id: statement.creditCard.id,
          name: statement.creditCard.name,
          bankName: statement.creditCard.bankName,
          last4Digits: statement.creditCard.last4Digits,
          closingDay: statement.creditCard.closingDay,
          dueDay: statement.creditCard.dueDay
        },
        closingDate: statement.closingDate,
        dueDate: statement.dueDate,
        totalAmount
      });
    } else {
      await tx.purchase.update({
        where: { id: generatedPurchaseId },
        data: {
          totalAmount: new Prisma.Decimal(totalAmount)
        }
      });
      // Reabrir a fatura CANCELA a parcela (rota /reopen, abaixo). Ao refechar,
      // so o valor era atualizado e o status continuava CANCELLED: a fatura
      // ficava fechada, com o valor certo, e o titulo INVISIVEL em Contas a
      // Pagar e nos paineis de caixa, que filtram status <> 'CANCELLED'.
      // Reviver e seguro: /reopen recusa reabrir fatura com parcela paga, entao
      // tudo que esta cancelado aqui foi cancelado por ela. O notIn protege o
      // caso de alguem fechar de novo uma fatura ja quitada.
      await tx.paymentInstallment.updateMany({
        where: {
          purchaseId: generatedPurchaseId,
          status: { notIn: ["PAID", "PAID_LATE"] }
        },
        data: {
          amount: new Prisma.Decimal(totalAmount),
          dueDate: statement.dueDate,
          status: "OPEN"
        }
      });
    }
    });
  } catch (error) {
    if (error instanceof RecusaDeFechamento) {
      response.status(error.status).json({ message: error.message });
      return;
    }
    throw error;
  }

  const updated = await cardStatementDetail(statement.id);
  await auditLog({
    userId: user.id,
    action: "CLOSE_CREDIT_CARD_STATEMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    previousValue: statement,
    newValue: updated,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json(updated);
});

cardsRouter.post("/statements/:id/reopen", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await cardStatementDetail(request.params.id);
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }

  if (statement.status !== "CLOSED" && statement.status !== "PAID") {
    response.status(400).json({
      message: `Nao e possivel reabrir fatura em status ${statement.status}. Apenas CLOSED ou PAID.`
    });
    return;
  }

  // Reabrir cancela o titulo no Contas a pagar: so com o motivo escrito, que fica registrado.
  const justificativa = String(request.body?.justificativa ?? "").trim();
  if (justificativa.length < JUSTIFICATIVA_MINIMA) {
    response.status(400).json({
      message: `Informe a justificativa da reabertura (pelo menos ${JUSTIFICATIVA_MINIMA} caracteres): ela fica registrada na fatura e na auditoria.`
    });
    return;
  }
  if (justificativa.length > 500) {
    response.status(400).json({ message: "A justificativa aceita ate 500 caracteres." });
    return;
  }

  // Reabrir cancela o titulo a pagar da fatura, o que muda o mes tanto quanto
  // fechar. Mesma trava, mesmas duas datas.
  try {
    await assertPeriodWritableForDate(statement.closingDate, "Reabertura de fatura de cartao");
    await assertPeriodWritableForDate(statement.dueDate, "Reabertura de fatura de cartao (vencimento)");
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Periodo fechado.") });
    return;
  }

  const REOPEN_BLOCKED_INSTALLMENT_PAID = "REOPEN_BLOCKED_INSTALLMENT_PAID";

  let installmentsCancelled = 0;

  try {
    await prisma.$transaction(async (tx) => {
      if (statement.generatedPurchaseId) {
        const installments = await tx.paymentInstallment.findMany({
          where: {
            purchaseId: statement.generatedPurchaseId,
            sourceType: "CARD_STATEMENT"
          },
          select: { id: true, status: true, paidDate: true }
        });

        const hasPaid = installments.some(
          (inst) => inst.status === "PAID" || inst.status === "PAID_LATE" || inst.paidDate !== null
        );

        if (hasPaid) {
          throw new Error(REOPEN_BLOCKED_INSTALLMENT_PAID);
        }

        const cancelled = await tx.paymentInstallment.updateMany({
          where: {
            purchaseId: statement.generatedPurchaseId,
            sourceType: "CARD_STATEMENT",
            status: { notIn: ["PAID", "PAID_LATE", "CANCELLED"] }
          },
          data: { status: "CANCELLED" }
        });

        installmentsCancelled = cancelled.count;
      }

      const registro = `Reaberta em ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} por ${user.name ?? "usuario"}: ${justificativa}`;
      await tx.creditCardStatement.update({
        where: { id: statement.id },
        data: { status: "OPEN", notes: [statement.notes, registro].filter(Boolean).join("\n") }
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message === REOPEN_BLOCKED_INSTALLMENT_PAID) {
      response.status(409).json({
        message: "Fatura possui parcela ja baixada. Reabertura bloqueada. Se necessario, estorne o pagamento antes."
      });
      return;
    }
    throw err;
  }

  const updated = await cardStatementDetail(statement.id);
  await auditLog({
    userId: user.id,
    action: "REOPEN_CREDIT_CARD_STATEMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    previousValue: statement,
    newValue: {
      status: "OPEN",
      previousStatus: statement.status,
      installmentsCancelled,
      justificativa
    },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json(updated);
});

cardsRouter.patch("/statements/:id/pay", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const statement = await cardStatementDetail(request.params.id);
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }
  if (!statement.generatedPurchaseId) {
    response.status(400).json({ message: "Fatura ainda nao gerou conta a pagar." });
    return;
  }
  // So fatura fechada se paga; e o pagamento nao pode contornar as duas regras do fechamento.
  if (statement.status !== "CLOSED") {
    response.status(409).json({ message: statement.status === "PAID" ? "Fatura ja paga." : "So uma fatura fechada pode ser paga. Feche a fatura antes." });
    return;
  }
  if (recusouLinhaForaDoDre(statement.items, response, await comprasComEstornoLancado(prisma, statement.items))) return;
  if (recusouExtratoDivergente(statement, response)) return;

  const paidDate = request.body.paidDate ? localDate(request.body.paidDate) : new Date();
  const paymentMethodName = asText(request.body.paymentMethodName) ?? "Cartao de credito/fatura";
  if (paymentMethodName.length > 80) {
    response.status(400).json({ message: "Forma de pagamento muito longa (maximo 80 caracteres)." });
    return;
  }
  // asNumber usa parseDecimalInput, que entende "1.234,56" — diferente de Number(),
  // que devolveria NaN. Esta rota nao tinha guarda nenhuma de valor: o NaN seguia
  // para a baixa da fatura. Mesma familia do F-33 e da baixa de parcela.
  const paidAmount = request.body.paidAmount != null
    ? asNumber(request.body.paidAmount)
    : Number(statement.totalAmount ?? 0);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    response.status(400).json({ message: "Valor pago invalido. Informe um numero maior que zero." });
    return;
  }

  const [installment] = await prisma.paymentInstallment.findMany({
    where: { purchaseId: statement.generatedPurchaseId },
    orderBy: { installment: "asc" }
  });
  if (!installment) {
    response.status(400).json({ message: "Conta a pagar da fatura nao encontrada." });
    return;
  }

  // Pagar a fatura grava paidDate na parcela — o mesmo campo que posiciona a despesa no
  // mes do DRE. Sem estas guardas, este caminho contorna as regras da baixa de contas a
  // pagar: dava para rebaixar, retroagir para um mes fechado ou datar no futuro por aqui.
  if (installment.paidDate || installment.status === "PAID" || installment.status === "PAID_LATE") {
    response.status(400).json({ message: "Fatura ja baixada. Estorne o pagamento em Contas a pagar antes de lancar uma nova baixa." });
    return;
  }

  const hoje = new Date();
  const soData = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (soData(paidDate).getTime() > soData(hoje).getTime()) {
    response.status(400).json({ message: "Data do pagamento nao pode ser futura." });
    return;
  }

  try {
    await assertPeriodWritableForDate(paidDate, "Pagamento de fatura de cartao");
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Periodo fechado.") });
    return;
  }
  const status = paidDate.getTime() > new Date(String(installment.dueDate ?? paidDate)).getTime() ? "PAID_LATE" : "PAID";
  // As duas gravacoes sao uma so operacao. Se a parcela baixasse e a fatura nao,
  // o Contas a Pagar mostraria a fatura paga enquanto ela seguiria em aberto — e a
  // guarda la em cima ("Fatura ja baixada") bloquearia a retentativa, exigindo
  // estorno manual para destravar. paidDate e o campo que posiciona a despesa no
  // mes do DRE: divergir aqui divergiria o mes.
  // Condicional: dois pagamentos ao mesmo tempo passam pelas guardas acima, mas so um grava.
  let jaBaixada = false;
  try {
  jaBaixada = await prisma.$transaction(async (tx) => {
    const baixada = await tx.paymentInstallment.updateMany({
      where: { id: installment.id, paidDate: null, status: { notIn: ["PAID", "PAID_LATE", "CANCELLED"] } },
      data: {
        paidDate,
        paidAmount: new Prisma.Decimal(paidAmount),
        paidPaymentMethodName: paymentMethodName,
        status
      }
    });
    if (baixada.count === 0) return true;
    const fatura = await tx.creditCardStatement.updateMany({ where: { id: statement.id, status: "CLOSED" }, data: { status: "PAID" } });
    if (fatura.count === 0) throw new RecusaDeFechamento(409, "A fatura mudou de situacao agora ha pouco. Nada foi baixado; recarregue a tela.");
    return false;
  });
  } catch (error) {
    if (error instanceof RecusaDeFechamento) {
      response.status(error.status).json({ message: error.message });
      return;
    }
    throw error;
  }
  if (jaBaixada) {
    response.status(409).json({ message: "Esta fatura foi baixada por outra pessoa agora ha pouco. Recarregue a tela." });
    return;
  }

  await auditLog({
    userId: user.id,
    action: "PAY_CREDIT_CARD_STATEMENT",
    entity: "CreditCardStatement",
    entityId: statement.id,
    previousValue: statement,
    newValue: { paidDate, paidAmount, paymentMethodName, status },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ id: statement.id, status: "PAID" });
});

cardsRouter.get("/statements/:id/pdf", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const statement = await cardStatementDetail(request.params.id);
  if (!statement) {
    response.status(404).json({ message: "Fatura nao encontrada." });
    return;
  }

  const pdf = createSimplePdf("Fatura de cartao", [
    {
      heading: "Resumo",
      lines: [
        `Cartao: ${statement.creditCard.name} - ${statement.creditCard.bankName} final ${statement.creditCard.last4Digits}`,
        `Competencia: ${String(statement.competenceMonth).padStart(2, "0")}/${statement.competenceYear}`,
        `Fechamento: ${formatDateValue(statement.closingDate)}`,
        `Vencimento: ${formatDateValue(statement.dueDate)}`,
        `Status: ${statement.status}`,
        `Total: ${formatCurrency(statement.totalAmount)}`,
        ...(statement.adjustments.length > 0
          ? [`Creditos e estornos incluidos: ${formatCurrency(statement.adjustments.reduce((soma, ajuste) => soma + Number(ajuste.amount), 0))}`]
          : [])
      ]
    },
    {
      heading: "Lancamentos",
      table: {
        headers: ["Data", "Descricao", "Fornecedor/Local", "Valor", "Parc.", "Conferido", "Divergencia", "Obs."],
        rows: statement.items.map((item) => [
          formatDateValue(item.itemDate),
          item.description,
          item.supplierName ?? item.purchase?.supplier?.name ?? "-",
          formatCurrency(item.value),
          item.installment ? `${item.installment}/${item.totalInstallments ?? "-"}` : "-",
          item.checked ? "Sim" : "Nao",
          item.hasDivergence ? "Sim" : "Nao",
          item.notes ?? "-"
        ])
      }
    },
    ...(statement.adjustments.length > 0
      ? [{
          heading: "Creditos e estornos",
          table: {
            headers: ["Data", "Descricao", "Tipo", "Valor"],
            rows: statement.adjustments.map((ajuste) => [
              formatDateValue(ajuste.adjustmentDate ?? ajuste.createdAt),
              ajuste.description,
              ajuste.kind === "ESTORNO" ? "Estorno" : "Cobranca ja estornada",
              formatCurrency(ajuste.amount)
            ])
          }
        }]
      : [])
  ]);

  await auditLog({
    userId: user.id,
    action: "GENERATE_CREDIT_CARD_STATEMENT_PDF",
    entity: "Report",
    entityId: statement.id,
    newValue: {
      creditCardId: statement.creditCardId,
      statementId: statement.id,
      totalItems: statement.items.length
    },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.setHeader("Content-Type", "application/pdf");
  response.setHeader("Content-Disposition", "attachment; filename=fatura-cartao.pdf");
  response.send(pdf);
});

// LEGADO — módulo Pequenos Gastos descontinuado. Rotas mantidas por compatibilidade; nunca foram usadas em produção (zero registros). Remover na Fase 2 de limpeza.
cardsRouter.get("/small-expenses", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const startDate = request.query.startDate ? localDate(request.query.startDate) : null;
  const endDate = request.query.endDate ? localDate(request.query.endDate) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);
  const employee = request.query.employee ? normalizeText(String(request.query.employee)) : null;
  const authorizedBy = request.query.authorizedBy ? normalizeText(String(request.query.authorizedBy)) : null;
  const origin = request.query.origin ? normalizeText(String(request.query.origin)) : null;
  const type = request.query.type ? String(request.query.type) : null;
  const supplier = request.query.supplier ? normalizeText(String(request.query.supplier)) : null;
  const paymentMethod = request.query.paymentMethod ? normalizeText(String(request.query.paymentMethod)) : null;
  const category = request.query.category ? normalizeText(String(request.query.category)) : null;
  const product = request.query.product ? normalizeText(String(request.query.product)) : null;

  const purchases = await prisma.purchase.findMany({
    where: {
      isSmallExpense: true,
      status: { not: "CANCELLED" },
      ...(startDate || endDate
        ? {
            purchaseDate: {
              ...(startDate ? { gte: startDate } : {}),
              ...(endDate ? { lte: endDate } : {})
            }
          }
        : {})
    },
    include: {
      supplier: true,
      paymentMethodRef: true,
      smallExpenseType: true,
      creditCard: true,
      items: { include: { product: { include: { category: true } } } }
    },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }]
  });

  const rows = purchases
    .map((purchase) => {
      const firstItem = purchase.items[0];
      const impactCmv = purchase.items.some((item) => item.product?.controlsStock !== false);
      const itemSummary = purchase.items.length > 1 ? `${firstItem?.rawProductName ?? firstItem?.product?.name ?? "-"} (+${purchase.items.length - 1})` : firstItem?.rawProductName ?? firstItem?.product?.name ?? "-";
      return {
        id: purchase.id,
        purchaseNumber: purchase.purchaseNumber,
        purchaseDate: purchase.purchaseDate,
        supplierName: purchase.supplier.name,
        supplierDocument: purchase.supplier.document,
        invoiceNumber: purchase.invoiceNumber,
        employee: purchase.smallExpenseResponsibleName ?? "-",
        authorizedBy: purchase.smallExpenseAuthorizedBy ?? "-",
        origin: purchase.smallExpenseMoneyOrigin ?? "-",
        smallExpenseType: purchase.smallExpenseType?.name ?? "-",
        item: itemSummary,
        category: firstItem?.product?.category?.name ?? firstItem?.rawCategory ?? "-",
        product: firstItem?.rawProductName ?? firstItem?.product?.name ?? "-",
        paymentMethod: purchase.paymentMethodRef?.name ?? purchase.paymentMethod ?? "-",
        notes: purchase.smallExpenseNotes ?? purchase.noInvoiceReason ?? "-",
        totalAmount: Number(purchase.totalAmount),
        impactCmv,
        controlsStock: impactCmv
      };
    })
    .filter((row) => {
      if (employee && !normalizeText(row.employee).includes(employee)) return false;
      if (authorizedBy && !normalizeText(row.authorizedBy).includes(authorizedBy)) return false;
      if (origin && !normalizeText(row.origin).includes(origin)) return false;
      if (type && normalizeText(row.smallExpenseType) !== normalizeText(type)) return false;
      if (supplier && !normalizeText(row.supplierName).includes(supplier)) return false;
      if (paymentMethod && !normalizeText(row.paymentMethod).includes(paymentMethod)) return false;
      if (category && !normalizeText(row.category).includes(category)) return false;
      if (product && !normalizeText(row.product).includes(product)) return false;
      return true;
    });

  const total = rows.reduce((sum, row) => sum + row.totalAmount, 0);
  const byOrigin = new Map<string, number>();
  const byEmployee = new Map<string, number>();
  const byType = new Map<string, number>();
  let impactCmvTotal = 0;
  let administrativeTotal = 0;
  for (const row of rows) {
    byOrigin.set(row.origin, (byOrigin.get(row.origin) ?? 0) + row.totalAmount);
    byEmployee.set(row.employee, (byEmployee.get(row.employee) ?? 0) + row.totalAmount);
    byType.set(row.smallExpenseType, (byType.get(row.smallExpenseType) ?? 0) + row.totalAmount);
    if (row.impactCmv) impactCmvTotal += row.totalAmount;
    else administrativeTotal += row.totalAmount;
  }

  response.json({
    rows,
    summary: {
      total,
      byOrigin: [...byOrigin.entries()].map(([label, amount]) => ({ label, amount })),
      byEmployee: [...byEmployee.entries()].map(([label, amount]) => ({ label, amount })),
      byType: [...byType.entries()].map(([label, amount]) => ({ label, amount })),
      impactCmvTotal,
      administrativeTotal
    }
  });
});

cardsRouter.get("/small-expenses.pdf", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const startDate = request.query.startDate ? localDate(request.query.startDate) : null;
  const endDate = request.query.endDate ? localDate(request.query.endDate) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);
  const data = await prisma.purchase.findMany({
    where: {
      isSmallExpense: true,
      status: { not: "CANCELLED" },
      ...(startDate || endDate
        ? {
            purchaseDate: {
              ...(startDate ? { gte: startDate } : {}),
              ...(endDate ? { lte: endDate } : {})
            }
          }
        : {})
    },
    include: {
      supplier: true,
      paymentMethodRef: true,
      smallExpenseType: true,
      items: { include: { product: { include: { category: true } } } }
    },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }]
  });

  const total = data.reduce((sum, purchase) => sum + Number(purchase.totalAmount), 0);
  const pdf = createSimplePdf("Pequenos gastos", [
    {
      heading: "Resumo",
      lines: [
        `Periodo: ${startDate ? formatDateValue(startDate) : "Inicio"} ate ${endDate ? formatDateValue(endDate) : "Hoje"}`,
        `Total: ${formatCurrency(total)}`,
        `Lancamentos: ${data.length}`
      ]
    },
    {
      heading: "Lancamentos",
      table: {
        headers: ["Data", "Pedido", "Fornecedor/Local", "Funcionario", "Autorizado por", "Origem", "Tipo", "Item", "Valor", "CMV"],
        rows: data.map((purchase) => {
          const firstItem = purchase.items[0];
          const impactCmv = purchase.items.some((item) => item.product?.controlsStock !== false);
          const itemSummary = purchase.items.length > 1 ? `${firstItem?.rawProductName ?? firstItem?.product?.name ?? "-"} (+${purchase.items.length - 1})` : firstItem?.rawProductName ?? firstItem?.product?.name ?? "-";
          return [
            formatDateValue(purchase.purchaseDate),
            purchase.purchaseNumber ?? "-",
            purchase.supplier.name,
            purchase.smallExpenseResponsibleName ?? "-",
            purchase.smallExpenseAuthorizedBy ?? "-",
            purchase.smallExpenseMoneyOrigin ?? "-",
            purchase.smallExpenseType?.name ?? "-",
            itemSummary,
            formatCurrency(purchase.totalAmount),
            impactCmv ? "Sim" : "Nao"
          ];
        })
      }
    }
  ]);

  await auditLog({
    userId: user.id,
    action: "GENERATE_SMALL_EXPENSES_PDF",
    entity: "Report",
    newValue: {
      startDate,
      endDate,
      rows: data.length,
      total
    },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.setHeader("Content-Type", "application/pdf");
  response.setHeader("Content-Disposition", "attachment; filename=pequenos-gastos.pdf");
  response.send(pdf);
});

cardsRouter.post("/link-purchase", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const purchaseId = asText(request.body.purchaseId);
  if (!purchaseId) {
    response.status(400).json({ message: "Compra obrigatoria." });
    return;
  }

  const [purchase] = await prisma.$queryRaw<Array<{
    id: string;
    purchaseDate: Date;
    creditCardId: string | null;
    smallExpenseMoneyOrigin: string | null;
    smallExpenseResponsibleName: string | null;
    smallExpenseAuthorizedBy: string | null;
    smallExpenseNotes: string | null;
    smallExpenseTypeId: string | null;
    totalAmount: Prisma.Decimal;
    supplierName: string;
    invoiceNumber: string | null;
    purchaseNumber: string | null;
    rawRow: unknown;
    status: string;
  }>>`
    SELECT p."id", COALESCE(p."cardChargeDate", p."purchaseDate") AS "purchaseDate", p."creditCardId", p."smallExpenseMoneyOrigin", p."smallExpenseResponsibleName", p."smallExpenseAuthorizedBy",
           p."smallExpenseNotes", p."smallExpenseTypeId", p."totalAmount", s."name" AS "supplierName", p."invoiceNumber", p."purchaseNumber",
           p."rawRow", p."status"
    FROM "Purchase" p
    JOIN "Supplier" s ON s."id" = p."supplierId"
    WHERE p."id" = ${purchaseId}
    LIMIT 1
  `;
  if (!purchase) {
    response.status(404).json({ message: "Compra nao encontrada." });
    return;
  }

  if (purchase.status !== "ACTIVE") {
    response.status(409).json({ message: "Compra cancelada nao entra na fatura. Restaure a compra antes." });
    return;
  }
  const linhasAtuais = await prisma.creditCardStatementItem.findMany({
    where: { purchaseId: purchase.id },
    include: { statement: { select: { status: true } } }
  });
  if (linhasAtuais.some((linha) => !STATUS_EDITAVEIS.includes(linha.statement.status))) {
    response.status(409).json({ message: "Alguma parcela desta compra esta em fatura fechada ou paga. Reabra a fatura antes de revincular." });
    return;
  }

  // Revincular nao pode achatar uma compra parcelada numa linha so: as parcelas que a compra ja tem
  // na fatura (ou as guardadas ao cancelar) sao refeitas, cada uma no seu cartao.
  await prisma.$transaction(async (tx) => {
    await reconstruirLinhasDaCompra(tx, purchase);
  });

  await auditLog({
    userId: user.id,
    action: "LINK_PURCHASE_TO_CREDIT_CARD",
    entity: "Purchase",
    entityId: purchaseId,
    newValue: { purchaseId },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ id: purchaseId });
});
