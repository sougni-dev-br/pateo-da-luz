import { ehCancelada, ehRecebida } from "./agile-situacao.js";
import crypto from "node:crypto";
import { assertPeriodWritableForDate } from "../../cmv-real/cmv-real.service.js";
import { isPeriodLockedError } from "../../cmv-real/period-locked-error.js";
import { REVENUE_CHANNEL_SALON, SOURCE_PLATFORM_PDV_NATIVO } from "../../monthly/revenue-channels.js";
import { prisma } from "../../../config/database.js";
import { auditLog } from "../../security/security-utils.js";
import { createCalendarDate } from "../../../shared/utils/calendar-date.js";
import { obterSaudeAgente } from "./agile-heartbeat.service.js";
import type { Prisma } from "@prisma/client";
import type {
  AgileSyncPayload,
  AgileSyncReport,
  AgileSyncStatus,
  AgileVenda,
  AgilePagamento,
  AgileItem
} from "./agile-sync.types.js";

// Origem fixa desta integração — usada para separar do faturamento manual
// e das outras origens (Delivery, iFood, etc). Toda linha vinda do Agile PDV
// carrega essa marca e vive isolada.
// "Salão" com acento é o mesmo channel usado por RevenueEntry manuais.
// Isso permite que a tela existente de Faturamento também exiba as entradas
// do Agile, filtradas pelo sourcePlatform quando necessário.
const CHANNEL = REVENUE_CHANNEL_SALON;
const SOURCE_PLATFORM = "AGILE_PDV";

// Só faturamos as RECEBIDAS — canceladas viram contador de aviso. Comanda em aberto não é nenhuma das
// duas e não entra em nada (ver agile-situacao.ts).

// Turnos: o Agile grava "Almoço" e "Jantar" (com acento). O comparador é
// case+accent insensitive porque já vi variação em outros exports.
function normalizarTurno(turno: string): "PRIMEIRO" | "SEGUNDO" | "OUTRO" {
  const norm = turno.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toUpperCase();
  if (norm.startsWith("ALMOC")) return "PRIMEIRO";
  if (norm.startsWith("JANTAR") || norm.startsWith("NOITE")) return "SEGUNDO";
  return "OUTRO";
}

// Mapeia meio de pagamento do Agile para um dos 5 buckets do RevenueEntry.
// Tudo que não bate cai em voucherAmount (bucket "outros") para não perder valor.
function classificarMeioPagamento(meio: string): "cash" | "pix" | "debit" | "credit" | "voucher" {
  const norm = meio.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toUpperCase();
  if (norm.includes("DINHEIRO")) return "cash";
  if (norm.includes("PIX")) return "pix";
  if (norm.includes("DEBITO")) return "debit";
  if (norm.includes("CREDITO")) return "credit";
  return "voucher";
}

// Só venda de MESA entra no faturamento do Salão. Viagem/delivery/balcão já são
// contados pelas plataformas de delivery — somar aqui repetiria a dupla contagem de
// abril/maio de 2026. Compara sem diferenciar caixa nem acento; vazio/ausente é mesa
// (o contrato antes de o campo existir).
function normalizarModoVenda(modo: string | null | undefined): string {
  const norm = (modo ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
  return norm === "" ? "mesa" : norm;
}

export function ehVendaDeMesa(modo: string | null | undefined): boolean {
  return normalizarModoVenda(modo) === "mesa";
}

export type ExcluidosPorModo = {
  vendas: number;
  pagamentos: number;
  itens: number;
  modos: Record<string, number>; // modo normalizado -> vendas excluídas
};

type DayAggregate = {
  date: string; // YYYY-MM-DD
  weekdayName: string | null;
  vendasRecebidas: Map<string, AgileVenda>; // nrseqvenda -> venda
  vendasCanceladas: number;
  pagamentos: AgilePagamento[];
};

// Agrupa as linhas dos CSVs por data. Trabalhamos com nrseqvenda como
// chave para deduplicar caso o mesmo pedido apareça em múltiplas
// linhas do CSV (defensivo — não deveria acontecer, mas o export do Agile
// já surpreendeu antes).
// Uma linha do PDV vira uma linha da tabela.
//
// `dt_movimento` chega como "YYYY-MM-DD". createCalendarDate ancora as 12:00 UTC,
// mesma convencao de TODO gravador de data do sistema — sem isso a linha cai no
// dia anterior quando lida em Sao Paulo, e a competencia de virada de mes erra.
// A competencia sai dos numeros da string, nao de getMonth() de um Date, para
// nao depender do fuso do processo (o mesmo erro que ja mordeu este repo).
// Nome de funcionario como o PDV mandou, so sem espaco sobrando; vazio vira null.
// NAO muda caixa: "Ana" e "ANA" continuam sendo o que o PDV disse que sao.
function limparNome(valor: string | null | undefined): string | null {
  const limpo = (valor ?? "").replace(/\s+/g, " ").trim();
  return limpo === "" ? null : limpo;
}

// "20:15", "9:05" e "20:15:30" viram "HH:MM"; qualquer outra coisa vira null.
function normalizarHora(valor: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec((valor ?? "").trim());
  if (!m) return null;
  const hora = Number(m[1]);
  const minuto = Number(m[2]);
  if (hora > 23 || minuto > 59) return null;
  return `${String(hora).padStart(2, "0")}:${m[2]}`;
}

// Uma venda do PDV vira uma linha de AgileSale. Mesma convencao de data do item:
// 12:00 UTC e competencia dos numeros da string, nao do fuso do processo.
export function mapSaleRow(venda: AgileVenda) {
  const [ano, mes, dia] = venda.dt_movimento.split("-").map(Number);
  return {
    saleId: venda.nrseqvenda,
    movementDate: createCalendarDate(ano, mes, dia),
    competenceYear: ano,
    competenceMonth: mes,
    shift: venda.turno,
    saleStatus: venda.situacao_da_venda,
    saleHour: normalizarHora(venda.hora),
    people: venda.qtd_pessoas,
    totalAmount: venda.vl_total,
    cancelledBy: limparNome(venda.func_cancelou),
    cancelReason: limparNome(venda.motivo_cancelamento),
    subtotalAmount: venda.vl_subtotal_itens,
    discountAmount: venda.vl_desconto,
    discountLabel: limparNome(venda.desconto)
  };
}

export function mapSaleItemRow(item: AgileItem) {
  const [ano, mes, dia] = item.dt_movimento.split("-").map(Number);
  return {
    saleId: item.nrseqvenda,
    itemSeq: item.nrseqitem,
    movementDate: createCalendarDate(ano, mes, dia),
    competenceYear: ano,
    competenceMonth: mes,
    shift: item.turno,
    saleStatus: item.situacao_da_venda,
    // O PDV manda string vazia quando nao tem codigo; vira null para nao poluir
    // o agrupamento por produto com uma chave "".
    productCode: item.cod_produto?.trim() ? item.cod_produto.trim() : null,
    productName: item.produto.trim(),
    productGroup: item.grupo_produto?.trim() ? item.grupo_produto.trim() : null,
    productCategory: item.categoria_produto?.trim() ? item.categoria_produto.trim() : null,
    quantity: item.qtd,
    totalAmount: item.vl_tot,
    launchedBy: limparNome(item.func_lancou),
    cancelledBy: limparNome(item.func_cancelou),
    cancelReason: limparNome(item.motivo_cancelamento)
  };
}

// Quantas linhas por ida ao banco. O agente reimportou o historico inteiro desde
// janeiro quando a integracao entrou no ar (07/07/2026); um payload assim tem
// dezenas de milhares de itens e nao pode virar uma query gigante.
const LOTE_ITENS = 500;

// O padrao do Prisma para transacao interativa e 5 s. Um reimport longo (meses de venda,
// itens e agora a venda detalhada) passa disso e o rollback levaria a RECEITA junto.
const TRANSACAO_SYNC = { timeout: 120_000, maxWait: 15_000 };

// Grava a venda ITEM A ITEM do salao.
//
// O agente sempre enviou `payload.itens` (produto, codigo, grupo, categoria,
// quantidade, valor) e o backend so lia `.length` para uma linha de log — o dado
// chegava todo dia e era descartado. Sem ele nao existe mix de vendas, e sem mix
// nao da para priorizar quais dos 217 pratos do cardapio merecem ficha tecnica
// primeiro.
//
// Substitui POR VENDA (delete + insert) em vez de upsert linha a linha: assim o
// reimport converge de verdade, inclusive quando o PDV corrige um item ou remove
// um de uma venda ja enviada. Upsert por chave natural deixaria o item removido
// para tras para sempre.
//
// Grava a linha CRUA, inclusive de venda cancelada — o status vai no registro e
// quem analisa filtra. O agregado diario ignora cancelada (vira receita errada),
// mas para entender mix de vendas o cancelamento e informacao, nao ruido.
//
// NAO respeita trava de periodo, de proposito: isto e dado analitico e nao
// alimenta DRE nem CMV (nada le esta tabela para compor faturamento). Bloquear em
// mes fechado abriria buraco no mix justamente nos meses ja apurados, que sao os
// que mais interessa analisar.
async function persistSaleItems(tx: Prisma.TransactionClient, itens: AgileItem[]): Promise<number> {
  if (itens.length === 0) return 0;

  const vendas = [...new Set(itens.map((item) => item.nrseqvenda))];
  for (let i = 0; i < vendas.length; i += LOTE_ITENS) {
    await tx.agileSaleItem.deleteMany({ where: { saleId: { in: vendas.slice(i, i + LOTE_ITENS) } } });
  }

  const linhas = itens.map(mapSaleItemRow);

  let gravados = 0;
  for (let i = 0; i < linhas.length; i += LOTE_ITENS) {
    // skipDuplicates porque o export do Agile as vezes repete a mesma linha — o
    // mesmo bug de relatorio que ja obriga a deduplicar nrseqvenda em agruparPorDia.
    const r = await tx.agileSaleItem.createMany({ data: linhas.slice(i, i + LOTE_ITENS), skipDuplicates: true });
    gravados += r.count;
  }
  return gravados;
}

// Grava a venda VENDA A VENDA (inclusive cancelada). Mesmo desenho do item: apaga as
// vendas que vai regravar e insere de novo, para o reimport convergir mesmo quando o
// PDV corrige uma venda ja enviada (cancelamento tardio, troca de funcionario).
// Dado analitico: nao respeita trava de periodo e nao alimenta DRE nem CMV.
export async function persistSales(tx: Prisma.TransactionClient, vendas: AgileVenda[]): Promise<number> {
  if (vendas.length === 0) return 0;

  const linhas = vendas.map(mapSaleRow);
  let gravadas = 0;
  for (let i = 0; i < linhas.length; i += LOTE_ITENS) {
    const lote = linhas.slice(i, i + LOTE_ITENS);
    await tx.agileSale.deleteMany({ where: { saleId: { in: lote.map((l) => l.saleId) } } });
    const r = await tx.agileSale.createMany({ data: lote, skipDuplicates: true });
    gravadas += r.count;
  }
  return gravadas;
}

export type VendaRemovida = { data: string; saleId: string; situacao: string; total: string };

// Remove da tabela venda a venda (e dos itens) o que o Agile deixou de exportar.
//
// persistSales/persistSaleItems so apagam para regravar o que VEIO no lote. Comanda excluida
// ou refeita no Agile depois do fechamento some do export e ficava parada aqui para sempre:
// o Salao do dia e regravado so com o que veio, mas as analises por item continuavam contando
// a venda sumida. A conciliacao de 07/12/2026 achou 5 vendas assim (31/10, 25/11, 26/11).
//
// So vale para os dias que vieram no lote com venda de mesa: para esses o export do dia esta
// completo (e o mesmo conjunto que acabou de regravar o Salao). Dia ausente do lote nao diz
// nada sobre as vendas dele e fica intocado. Venda que virou viagem/delivery tambem sai: esta
// tabela e so de mesa. Item cuja venda veio so no relatorio de produtos e mantido.
export async function removerVendasQueSumiram(
  tx: Prisma.TransactionClient,
  vendasMesa: AgileVenda[],
  itensMesa: AgileItem[]
): Promise<{ removidas: VendaRemovida[]; itens: number }> {
  const vendasPorDia = new Map<string, Set<string>>();
  for (const v of vendasMesa) vendasPorDia.set(v.dt_movimento, (vendasPorDia.get(v.dt_movimento) ?? new Set()).add(v.nrseqvenda));
  const itensPorDia = new Map<string, Set<string>>();
  for (const i of itensMesa) itensPorDia.set(i.dt_movimento, (itensPorDia.get(i.dt_movimento) ?? new Set()).add(i.nrseqvenda));

  const removidas: VendaRemovida[] = [];
  let itens = 0;
  for (const [dia, idsDoDia] of vendasPorDia) {
    const inicio = new Date(`${dia}T00:00:00.000Z`);
    const intervalo = { gte: inicio, lt: new Date(inicio.getTime() + 24 * 60 * 60 * 1000) };
    const sumidas = await tx.agileSale.findMany({
      where: { movementDate: intervalo, saleId: { notIn: [...idsDoDia] } },
      select: { saleId: true, saleStatus: true, totalAmount: true }
    });
    if (sumidas.length > 0) {
      await tx.agileSale.deleteMany({ where: { saleId: { in: sumidas.map((v) => v.saleId) } } });
      removidas.push(...sumidas.map((v) => ({ data: dia, saleId: v.saleId, situacao: v.saleStatus, total: String(v.totalAmount) })));
    }
    const comItem = new Set([...idsDoDia, ...(itensPorDia.get(dia) ?? [])]);
    const r = await tx.agileSaleItem.deleteMany({ where: { movementDate: intervalo, saleId: { notIn: [...comItem] } } });
    itens += r.count;
  }
  return { removidas, itens };
}

export function agruparPorDia(payload: AgileSyncPayload): {
  dias: Map<string, DayAggregate>;
  duplicatasNrseqvenda: number;
  itensMesa: AgileItem[];
  // Todas as vendas de mesa sem duplicata, inclusive as canceladas (o agregado do dia
  // so enxerga as recebidas).
  vendasMesa: AgileVenda[];
  naoMesa: ExcluidosPorModo;
} {
  const vendasMesa: AgileVenda[] = [];
  const dias = new Map<string, DayAggregate>();
  const naoMesa: ExcluidosPorModo = { vendas: 0, pagamentos: 0, itens: 0, modos: {} };
  const vendasNaoMesa = new Set<string>();
  // O export do Agile ocasionalmente emite a mesma nrseqvenda em 2+ linhas
  // (bug conhecido do relatório, não do PDV). Deduplicamos silenciosamente
  // e contamos para retornar em `avisos`.
  const nrseqvendaVistas = new Set<string>();
  let duplicatasNrseqvenda = 0;

  function pegar(date: string, weekdayName: string | null | undefined): DayAggregate {
    let agg = dias.get(date);
    if (!agg) {
      agg = {
        date,
        weekdayName: weekdayName ?? null,
        vendasRecebidas: new Map(),
        vendasCanceladas: 0,
        pagamentos: []
      };
      dias.set(date, agg);
    }
    if (!agg.weekdayName && weekdayName) agg.weekdayName = weekdayName;
    return agg;
  }

  for (const venda of payload.vendas) {
    if (nrseqvendaVistas.has(venda.nrseqvenda)) {
      duplicatasNrseqvenda += 1;
      continue;
    }
    nrseqvendaVistas.add(venda.nrseqvenda);
    // Antes de pegar(): dia com só venda fora do Salão não pode virar dia zerado.
    if (!ehVendaDeMesa(venda.modo_venda)) {
      const modo = normalizarModoVenda(venda.modo_venda);
      vendasNaoMesa.add(venda.nrseqvenda);
      naoMesa.vendas += 1;
      naoMesa.modos[modo] = (naoMesa.modos[modo] ?? 0) + 1;
      continue;
    }
    vendasMesa.push(venda);
    const agg = pegar(venda.dt_movimento, venda.dia_da_semana);
    if (ehRecebida(venda.situacao_da_venda)) {
      agg.vendasRecebidas.set(venda.nrseqvenda, venda);
    } else if (ehCancelada(venda.situacao_da_venda)) {
      agg.vendasCanceladas += 1;
    }
  }

  for (const pgto of payload.pagamentos) {
    // O pagamento acompanha a venda: se a venda ficou fora do Salão, ele também.
    if (vendasNaoMesa.has(pgto.nrseqvenda) || !ehVendaDeMesa(pgto.modo_venda)) {
      naoMesa.pagamentos += 1;
      continue;
    }
    if (!ehRecebida(pgto.situacao_da_venda)) continue;
    const agg = pegar(pgto.dt_movimento, null);
    agg.pagamentos.push(pgto);
  }

  const itensMesa = payload.itens.filter((item) => {
    const fora = vendasNaoMesa.has(item.nrseqvenda) || !ehVendaDeMesa(item.modo_venda);
    if (fora) naoMesa.itens += 1;
    return !fora;
  });

  return { dias, duplicatasNrseqvenda, itensMesa, vendasMesa, naoMesa };
}

type DayEntryPayload = {
  date: Date;
  competenceYear: number;
  competenceMonth: number;
  weekdayName: string | null;
  grossAmount: number; // vl_total das vendas RECEBIDAS (com serviço)
  serviceAmount: number; // vl_servico_inf somado
  discounts: number; // vl_desconto somado
  netAmount: number; // gross - service. O desconto NÃO entra: o vl_total do Agile já vem abatido dele.
  tickets: number;
  ticketAverage: number | null;
  peopleServed: number;
  salesFirstShift: number;
  ticketsFirstShift: number;
  peopleFirstShift: number;
  salesSecondShift: number;
  ticketsSecondShift: number;
  peopleSecondShift: number;
  cashAmount: number;
  pixAmount: number;
  debitAmount: number;
  creditAmount: number;
  voucherAmount: number;
  shift1Cash: number;
  shift1Pix: number;
  shift1Card: number; // credito + debito, mantido para quem ja le o campo
  shift1Credit: number;
  shift1Debit: number;
  shift1Service: number;
  shift2Cash: number;
  shift2Pix: number;
  shift2Card: number;
  shift2Credit: number;
  shift2Debit: number;
  shift2Service: number;
};

export function calcularDia(agg: DayAggregate): DayEntryPayload {
  let grossAmount = 0;
  let serviceAmount = 0;
  let discounts = 0;
  let peopleServed = 0;
  let salesFirstShift = 0;
  let ticketsFirstShift = 0;
  let peopleFirstShift = 0;
  let salesSecondShift = 0;
  let ticketsSecondShift = 0;
  let peopleSecondShift = 0;
  let shift1Service = 0;
  let shift2Service = 0;

  for (const venda of agg.vendasRecebidas.values()) {
    grossAmount += venda.vl_total;
    serviceAmount += venda.vl_servico_inf;
    discounts += venda.vl_desconto;
    const pessoas = Number(venda.qtd_pessoas ?? 0);
    peopleServed += pessoas;
    const turno = normalizarTurno(venda.turno);
    if (turno === "PRIMEIRO") {
      salesFirstShift += venda.vl_total;
      ticketsFirstShift += 1;
      peopleFirstShift += pessoas;
      shift1Service += venda.vl_servico_inf;
    } else if (turno === "SEGUNDO") {
      salesSecondShift += venda.vl_total;
      ticketsSecondShift += 1;
      peopleSecondShift += pessoas;
      shift2Service += venda.vl_servico_inf;
    }
  }

  const tickets = agg.vendasRecebidas.size;
  const netAmount = grossAmount - serviceAmount;

  let cashAmount = 0;
  let pixAmount = 0;
  let debitAmount = 0;
  let creditAmount = 0;
  let voucherAmount = 0;
  let shift1Cash = 0;
  let shift1Pix = 0;
  let shift1Credit = 0;
  let shift1Debit = 0;
  let shift2Cash = 0;
  let shift2Pix = 0;
  let shift2Credit = 0;
  let shift2Debit = 0;

  for (const pgto of agg.pagamentos) {
    // Só considera pagamento cuja venda entrou como RECEBIDA no agregado.
    if (!agg.vendasRecebidas.has(pgto.nrseqvenda)) continue;
    const bucket = classificarMeioPagamento(pgto.meio_pagamento);
    const valor = pgto.vl_recebido;
    if (bucket === "cash") cashAmount += valor;
    else if (bucket === "pix") pixAmount += valor;
    else if (bucket === "debit") debitAmount += valor;
    else if (bucket === "credit") creditAmount += valor;
    else voucherAmount += valor;

    const turno = normalizarTurno(pgto.turno);
    if (turno === "PRIMEIRO") {
      if (bucket === "cash") shift1Cash += valor;
      else if (bucket === "pix") shift1Pix += valor;
      else if (bucket === "credit") shift1Credit += valor;
      else if (bucket === "debit") shift1Debit += valor;
    } else if (turno === "SEGUNDO") {
      if (bucket === "cash") shift2Cash += valor;
      else if (bucket === "pix") shift2Pix += valor;
      else if (bucket === "credit") shift2Credit += valor;
      else if (bucket === "debit") shift2Debit += valor;
    }
  }

  const [year, month, day] = agg.date.split("-").map(Number);
  const date = createCalendarDate(year, month, day);

  return {
    date,
    competenceYear: year,
    competenceMonth: month,
    weekdayName: agg.weekdayName,
    grossAmount: round2(grossAmount),
    serviceAmount: round2(serviceAmount),
    discounts: round2(discounts),
    netAmount: round2(netAmount),
    tickets,
    ticketAverage: tickets > 0 ? round2(grossAmount / tickets) : null,
    peopleServed,
    salesFirstShift: round2(salesFirstShift),
    ticketsFirstShift,
    peopleFirstShift,
    salesSecondShift: round2(salesSecondShift),
    ticketsSecondShift,
    peopleSecondShift,
    cashAmount: round2(cashAmount),
    pixAmount: round2(pixAmount),
    debitAmount: round2(debitAmount),
    creditAmount: round2(creditAmount),
    voucherAmount: round2(voucherAmount),
    shift1Cash: round2(shift1Cash),
    shift1Pix: round2(shift1Pix),
    shift1Card: round2(shift1Credit + shift1Debit),
    shift1Credit: round2(shift1Credit),
    shift1Debit: round2(shift1Debit),
    shift1Service: round2(shift1Service),
    shift2Cash: round2(shift2Cash),
    shift2Pix: round2(shift2Pix),
    shift2Card: round2(shift2Credit + shift2Debit),
    shift2Credit: round2(shift2Credit),
    shift2Debit: round2(shift2Debit),
    shift2Service: round2(shift2Service)
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function importAgileSync(payload: AgileSyncPayload): Promise<AgileSyncReport> {
  const { dias: agregados, duplicatasNrseqvenda, itensMesa, vendasMesa, naoMesa } = agruparPorDia(payload);
  const dias = Array.from(agregados.values())
    .map(calcularDia)
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  const batchId = crypto.randomUUID();
  const avisos: string[] = [];
  const vendasCanceladasIgnoradas = Array.from(agregados.values()).reduce(
    (sum, d) => sum + d.vendasCanceladas,
    0
  );
  if (duplicatasNrseqvenda > 0) {
    avisos.push(`${duplicatasNrseqvenda} linha(s) duplicada(s) por nrseqvenda foram deduplicadas.`);
  }

  // O sync grava faturamento; um mes travado ou periodo de CMV fechado nao pode ser
  // reescrito pelo agente. Dias bloqueados sao pulados e reportados, para nao derrubar
  // o sync dos dias abertos nem manter o agente em erro permanente.
  //
  // So a TRAVA vira "dia pulado". Qualquer outro erro (banco fora, timeout) sobe e falha o
  // sync inteiro, antes de gravar qualquer coisa: o agente tenta de novo (retry com espera)
  // e o proximo sync cobre os ultimos 5 dias. Engolir o erro como "periodo fechado"
  // deixava o faturamento do dia sem gravar e a auditoria acusava um bloqueio que nao existia.
  const diasBloqueados: string[] = [];
  const diasGravaveis: typeof dias = [];
  for (const dia of dias) {
    try {
      await assertPeriodWritableForDate(dia.date, "Sincronizacao do Agile PDV");
      diasGravaveis.push(dia);
    } catch (error: unknown) {
      if (!isPeriodLockedError(error)) throw error;
      diasBloqueados.push(dia.date.toISOString().slice(0, 10));
    }
  }
  if (diasBloqueados.length > 0) {
    avisos.push(
      `${diasBloqueados.length} dia(s) nao gravado(s) por periodo fechado/mes travado: ${diasBloqueados.join(", ")}.`
    );

    // Este e o aviso mais consequente que esta funcao emite: sao dias cujo
    // faturamento NAO entrou no sistema. E ele ia apenas no retorno HTTP, que quem
    // le e o agente na maquina do PDV. Ninguem ficaria sabendo que faltou receita —
    // so apareceria depois, como um buraco no mes, sem explicacao.
    //
    // Ainda nao aconteceu (conferido em 09/2026: zero dias faltando na janela
    // sincronizada), mas o gatilho esta armado: ha periodo de CMV fechado, e o
    // agente segue sincronizando todo dia.
    await auditLog({
      userId: null,
      action: "AGILE_SYNC_BLOCKED_BY_PERIOD_LOCK",
      entity: "RevenueEntry",
      entityId: null,
      newValue: {
        batchId,
        dias: diasBloqueados.length,
        datas: diasBloqueados,
        motivo: "periodo de CMV fechado ou mes travado — o faturamento desses dias NAO foi gravado"
      }
    });
  }

  // Auditoria/aviso das vendas fora do Salao so DEPOIS do laco da trava: se a checagem falhar e o
  // sync subir o erro, o agente tenta de novo e nada fica auditado em duplicidade.
  // Venda que não é de mesa NÃO entra no Salão (nem o pagamento, nem o item). Fica
  // registrado, porque é faturamento que o PDV mandou e o ERP não somou aqui: se for
  // delivery/viagem de verdade, quem o conta são as plataformas; se for um modo novo
  // que deveria ser Salão, alguém precisa ver isto e decidir.
  if (naoMesa.vendas > 0 || naoMesa.pagamentos > 0 || naoMesa.itens > 0) {
    const porModo = Object.entries(naoMesa.modos).map(([modo, qtd]) => `${modo}: ${qtd}`).join(", ");
    avisos.push(
      `${naoMesa.vendas} venda(s) com modo diferente de "mesa" ficaram fora do Salao (${porModo || "sem modo informado"}); ` +
      `${naoMesa.pagamentos} pagamento(s) e ${naoMesa.itens} item(ns) junto.`
    );
    await auditLog({
      userId: null,
      action: "AGILE_SYNC_NON_TABLE_SALES_EXCLUDED",
      entity: "RevenueEntry",
      entityId: null,
      newValue: {
        batchId,
        periodo: `${payload.periodoInicio}..${payload.periodoFim}`,
        vendas: naoMesa.vendas,
        pagamentos: naoMesa.pagamentos,
        itens: naoMesa.itens,
        modos: naoMesa.modos,
        motivo: "modo_venda diferente de mesa nao compoe o faturamento do Salao"
      }
    });
  }

  let diasCriados = 0;
  let diasAtualizados = 0;
  let itensGravados = 0;
  let vendasProcessadas = 0;
  let totalBruto = 0;
  let totalLiquido = 0;
  let totalServico = 0;
  let totalTickets = 0;

  // Dias em que assumimos um lancamento de outra origem. Declarado FORA da
  // transacao porque o aviso e montado depois que ela fecha.
  const adotados: Array<{ data: Date; origemAnterior: string; valorAnterior: string }> = [];
  let sumidas: { removidas: VendaRemovida[]; itens: number } = { removidas: [], itens: 0 };
  const diasCancelados: string[] = [];

  await prisma.$transaction(async (tx) => {
    // Cria o batch mesmo se não houver dias — assim /status detecta a
    // execução do agente e o Eli sabe que rodou (mesmo em dia vazio).
    await tx.$executeRaw`
      INSERT INTO "RevenueImportBatch" (
        "id", "importFileId", "originalFileName", "sheetName",
        "competenceYear", "competenceMonth", "defaultChannel", "notes",
        "totalRows", "importedRows", "ignoredRows", "overwrittenRows", "createdAt"
      ) VALUES (
        ${batchId},
        ${`agile-sync-${batchId}`},
        ${`Agile PDV ${payload.periodoInicio}..${payload.periodoFim}`},
        ${payload.agenteHost ?? null},
        ${dias[0]?.competenceYear ?? new Date().getFullYear()},
        ${dias[0]?.competenceMonth ?? new Date().getMonth() + 1},
        ${CHANNEL},
        ${`Import Agile PDV. Vendas: ${payload.vendas.length}, Pagamentos: ${payload.pagamentos.length}, Itens: ${payload.itens.length}`},
        ${payload.vendas.length},
        0, 0, 0,
        CURRENT_TIMESTAMP
      )
    `;

    for (const dia of diasGravaveis) {
      // A busca por duplicata NAO pode filtrar pela propria plataforma. Filtrando,
      // ela so enxergava lancamentos do proprio Agile e nao via o do mesmo dia
      // vindo de planilha — criando um segundo. Foi o que aconteceu quando a
      // integracao entrou no ar em 07/07/2026 e reimportou o historico desde
      // janeiro: abril e maio de 2026 ficaram com o faturamento de salao
      // DOBRADO, R$ [valor] contados duas vezes.
      //
      // O PDV e a fonte autoritativa do salao, entao quando existe lancamento de
      // outra origem para o mesmo dia e canal nos assumimos aquele registro em vez
      // de criar outro. A adocao vira aviso no retorno da sincronizacao e na tela
      // de status: assumir dado lancado a mao sem avisar seria trocar um problema
      // por outro, e foi o silencio que deixou abril e maio dobrados por 3 meses.
      // Intervalo do dia, nao igualdade. A igualdade so funcionava porque TODO
      // gravador de RevenueEntry ancora as 12:00 UTC — um acoplamento implicito
      // entre esta busca e cada escritor do sistema. Basta uma origem gravando em
      // outro horario para esta consulta ficar cega e criar o segundo lancamento,
      // que e exatamente o defeito descrito acima. O 99Food ja gravou 00:00 por um
      // periodo; se aquilo tivesse acontecido no canal Salao, abril e maio se
      // repetiriam. O intervalo nao depende de ninguem ancorar nada.
      //
      // A unica origem que NAO se adota e o PDV nativo: num dia misto cada venda vive
      // num sistema so e o Salao e a soma das duas linhas. Adotar a nativa apagaria a
      // receita dela. IS DISTINCT FROM porque `<>` descartaria tambem a linha sem origem,
      // e e justamente essa a que precisa continuar sendo adotada.
      //
      // Desempate: `= 'AGILE_PDV'` da NULL para linha sem origem, e NULL vem primeiro em
      // DESC no Postgres; a linha manual passaria na frente da do proprio Agile.
      const inicioDia = new Date(Date.UTC(
        dia.date.getUTCFullYear(), dia.date.getUTCMonth(), dia.date.getUTCDate(), 0, 0, 0, 0
      ));
      const fimDia = new Date(inicioDia.getTime() + 24 * 60 * 60 * 1000);
      const existente = await tx.$queryRaw<Array<{ id: string; sourcePlatform: string | null; grossAmount: unknown }>>`
        SELECT "id", "sourcePlatform", "grossAmount" FROM "RevenueEntry"
        WHERE "date" >= ${inicioDia} AND "date" < ${fimDia}
          AND "channel" = ${CHANNEL}
          AND "status" <> 'CANCELLED'
          AND "sourcePlatform" IS DISTINCT FROM ${SOURCE_PLATFORM_PDV_NATIVO}
        ORDER BY ("sourcePlatform" IS NOT DISTINCT FROM ${SOURCE_PLATFORM}) DESC, "createdAt" ASC, "id" ASC
        LIMIT 1
      `;

      const adotandoDeOutraOrigem = Boolean(existente[0]) && existente[0].sourcePlatform !== SOURCE_PLATFORM;
      if (adotandoDeOutraOrigem) {
        adotados.push({
          data: dia.date,
          origemAnterior: existente[0].sourcePlatform ?? "(manual)",
          valorAnterior: String(existente[0].grossAmount ?? "")
        });
      }

      if (existente[0]) {
        await tx.$executeRaw`
          UPDATE "RevenueEntry" SET
            "sourcePlatform" = ${SOURCE_PLATFORM},
            "competenceYear" = ${dia.competenceYear},
            "competenceMonth" = ${dia.competenceMonth},
            "weekdayName" = ${dia.weekdayName},
            "description" = ${`Agile PDV - ${dia.weekdayName ?? ""}`.trim()},
            "grossAmount" = ${dia.grossAmount},
            "discounts" = ${dia.discounts},
            "netAmount" = ${dia.netAmount},
            "serviceAmount" = ${dia.serviceAmount},
            "tickets" = ${dia.tickets},
            "ticketAverage" = ${dia.ticketAverage},
            "peopleServed" = ${dia.peopleServed},
            "salesFirstShift" = ${dia.salesFirstShift},
            "ticketsFirstShift" = ${dia.ticketsFirstShift},
            "peopleFirstShift" = ${dia.peopleFirstShift},
            "salesSecondShift" = ${dia.salesSecondShift},
            "ticketsSecondShift" = ${dia.ticketsSecondShift},
            "peopleSecondShift" = ${dia.peopleSecondShift},
            "cashAmount" = ${dia.cashAmount},
            "pixAmount" = ${dia.pixAmount},
            "debitAmount" = ${dia.debitAmount},
            "creditAmount" = ${dia.creditAmount},
            "voucherAmount" = ${dia.voucherAmount},
            "shift1Cash" = ${dia.shift1Cash},
            "shift1Pix" = ${dia.shift1Pix},
            "shift1Card" = ${dia.shift1Card},
            "shift1Credit" = ${dia.shift1Credit},
            "shift1Debit" = ${dia.shift1Debit},
            "shift1Service" = ${dia.shift1Service},
            "shift2Cash" = ${dia.shift2Cash},
            "shift2Pix" = ${dia.shift2Pix},
            "shift2Card" = ${dia.shift2Card},
            "shift2Credit" = ${dia.shift2Credit},
            "shift2Debit" = ${dia.shift2Debit},
            "shift2Service" = ${dia.shift2Service},
            "status" = 'ACTIVE',
            "importBatchId" = ${batchId},
            "updatedAt" = CURRENT_TIMESTAMP
          WHERE "id" = ${existente[0].id}
        `;
        diasAtualizados += 1;
      } else {
        // Cancelado no ERP não volta só porque o PDV mandou o dia de novo.
        const cancelada = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "RevenueEntry"
          WHERE "date" >= ${inicioDia} AND "date" < ${fimDia}
            AND "channel" = ${CHANNEL}
            AND "status" = 'CANCELLED'
            AND "sourcePlatform" = ${SOURCE_PLATFORM}
          LIMIT 1
        `;
        if (cancelada[0]) {
          diasCancelados.push(dia.date.toISOString().slice(0, 10));
          continue;
        }
        await tx.$executeRaw`
          INSERT INTO "RevenueEntry" (
            "id", "date", "competenceYear", "competenceMonth",
            "channel", "sourcePlatform", "description",
            "grossAmount", "discounts", "platformFees", "netAmount", "serviceAmount",
            "tickets", "ticketAverage", "peopleServed",
            "salesFirstShift", "ticketsFirstShift", "peopleFirstShift",
            "salesSecondShift", "ticketsSecondShift", "peopleSecondShift",
            "repiqueAmount", "salesTables", "ticketsTables",
            "weekdayName", "paymentMethod",
            "cashAmount", "pixAmount", "debitAmount", "creditAmount", "voucherAmount",
            "shift1Cash", "shift1Pix", "shift1Card", "shift1Ticket", "shift1Service", "shift1Tcs",
            "shift2Cash", "shift2Pix", "shift2Card", "shift2Ticket", "shift2Service", "shift2Tcs",
            "shift1Credit", "shift1Debit", "shift2Credit", "shift2Debit",
            "tcsAmount", "status", "importBatchId", "createdAt", "updatedAt"
          ) VALUES (
            ${crypto.randomUUID()}, ${dia.date}, ${dia.competenceYear}, ${dia.competenceMonth},
            ${CHANNEL}, ${SOURCE_PLATFORM}, ${`Agile PDV - ${dia.weekdayName ?? ""}`.trim()},
            ${dia.grossAmount}, ${dia.discounts}, 0, ${dia.netAmount}, ${dia.serviceAmount},
            ${dia.tickets}, ${dia.ticketAverage}, ${dia.peopleServed},
            ${dia.salesFirstShift}, ${dia.ticketsFirstShift}, ${dia.peopleFirstShift},
            ${dia.salesSecondShift}, ${dia.ticketsSecondShift}, ${dia.peopleSecondShift},
            0, 0, 0,
            ${dia.weekdayName}, NULL,
            ${dia.cashAmount}, ${dia.pixAmount}, ${dia.debitAmount}, ${dia.creditAmount}, ${dia.voucherAmount},
            ${dia.shift1Cash}, ${dia.shift1Pix}, ${dia.shift1Card}, 0, ${dia.shift1Service}, 0,
            ${dia.shift2Cash}, ${dia.shift2Pix}, ${dia.shift2Card}, 0, ${dia.shift2Service}, 0,
            ${dia.shift1Credit}, ${dia.shift1Debit}, ${dia.shift2Credit}, ${dia.shift2Debit},
            0, 'ACTIVE', ${batchId}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
          )
        `;
        diasCriados += 1;
      }

      vendasProcessadas += dia.tickets;
      totalBruto += dia.grossAmount;
      totalLiquido += dia.netAmount;
      totalServico += dia.serviceAmount;
      totalTickets += dia.tickets;
    }

    itensGravados = await persistSaleItems(tx, itensMesa);
    await persistSales(tx, vendasMesa);
    sumidas = await removerVendasQueSumiram(tx, vendasMesa, itensMesa);

    await tx.$executeRaw`
      UPDATE "RevenueImportBatch"
        SET "importedRows" = ${diasCriados + diasAtualizados},
            "overwrittenRows" = ${diasAtualizados},
            "ignoredRows" = ${vendasCanceladasIgnoradas}
        WHERE "id" = ${batchId}
    `;
  }, TRANSACAO_SYNC);

  if (sumidas.removidas.length > 0 || sumidas.itens > 0) {
    avisos.push(
      `${sumidas.removidas.length} venda(s) que o Agile não exporta mais foram removidas da tabela venda a venda ` +
      `(${sumidas.itens} item(ns)); o Salão do dia já segue o que o Agile exporta.`
    );
    await auditLog({
      userId: null,
      action: "AGILE_SYNC_SALES_REMOVED",
      entity: "AgileSale",
      entityId: null,
      newValue: {
        batchId,
        vendas: sumidas.removidas.length,
        itens: sumidas.itens,
        removidas: sumidas.removidas.slice(0, 60),
        truncado: sumidas.removidas.length > 60,
        motivo: "venda guardada de um dia do lote que nao veio no export do Agile (excluida, refeita ou mudou de modo)"
      }
    });
  }

  if (diasCancelados.length > 0) {
    avisos.push(
      `${diasCancelados.length} dia(s) com faturamento cancelado no ERP nao foram regravados: ${diasCancelados.join(", ")}.`
    );
  }

  if (vendasCanceladasIgnoradas > 0) {
    avisos.push(`${vendasCanceladasIgnoradas} venda(s) cancelada(s) foram ignoradas.`);
  }

  // Adotar lancamento de outra origem e o oposto de silencioso: aparece no
  // retorno da sincronizacao e na tela de status. Foi a ausencia desse aviso
  // que deixou abril e maio dobrados por tres meses sem ninguem notar.
  if (adotados.length > 0) {
    const exemplos = adotados.slice(0, 3).map((a) => a.data.toISOString().slice(0, 10)).join(", ");
    avisos.push(
      `${adotados.length} dia(s) ja tinham lancamento de outra origem e foram assumidos pelo PDV ` +
      `em vez de duplicados (${exemplos}${adotados.length > 3 ? ", ..." : ""}).`
    );

    // O aviso acima vai no retorno HTTP — que quem le e o AGENTE na maquina do PDV,
    // nao uma pessoa. Adotar sobrescreve um lancamento de receita existente: troca a
    // origem e os valores de um dia inteiro. Era a unica escrita destrutiva do
    // sistema sem rastro nenhum (este arquivo nao tinha uma chamada de auditLog).
    // O valor anterior ja era capturado em adotados e descartado; agora fica.
    await auditLog({
      userId: null,
      action: "AGILE_ADOPTED_EXISTING_REVENUE",
      entity: "RevenueEntry",
      entityId: null,
      newValue: {
        batchId,
        dias: adotados.length,
        lancamentos: adotados.slice(0, 60).map((a) => ({
          data: a.data.toISOString().slice(0, 10),
          origemAnterior: a.origemAnterior,
          valorAnterior: a.valorAnterior
        })),
        truncado: adotados.length > 60
      }
    });
  }

  return {
    batchId,
    periodoInicio: payload.periodoInicio,
    periodoFim: payload.periodoFim,
    diasImportados: diasCriados + diasAtualizados,
    diasCriados,
    diasAtualizados,
    vendasProcessadas,
    vendasCanceladasIgnoradas,
    itensGravados,
    totalBruto: round2(totalBruto),
    totalLiquido: round2(totalLiquido),
    totalServico: round2(totalServico),
    totalTickets,
    avisos
  };
}

// O aviso do agente é um extra do /status: se a leitura falhar (ex.: código novo no ar
// antes da migration da tabela de heartbeat), o resto do status precisa continuar
// chegando à tela em vez de virar 500.
async function obterSaudeAgenteOuNulo() {
  try {
    return await obterSaudeAgente();
  } catch (error: unknown) {
    console.error("Falha ao ler heartbeat do agente do Agile PDV", error);
    return undefined;
  }
}

export async function getAgileSyncStatus(): Promise<AgileSyncStatus> {
  // Fonte primária: RevenueImportBatch com importFileId prefixado 'agile-sync-'.
  // Fonte de fallback: se o batch nao for encontrado (dados legados,
  // discrepancia de prefix), usa o updatedAt do RevenueEntry mais recente
  // com sourcePlatform='AGILE_PDV' como aproximacao de "ultima sync".
  const ultimoBatch = await prisma.$queryRaw<Array<{
    id: string;
    createdAt: Date;
    importedRows: number;
    originalFileName: string | null;
  }>>`
    SELECT "id", "createdAt", "importedRows", "originalFileName"
    FROM "RevenueImportBatch"
    WHERE "importFileId" LIKE 'agile-sync-%'
    ORDER BY "createdAt" DESC
    LIMIT 1
  `;

  const total = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM "RevenueEntry"
    WHERE "channel" = ${CHANNEL} AND "sourcePlatform" = ${SOURCE_PLATFORM} AND "status" <> 'CANCELLED'
  `;

  // originalFileName tem o formato "Agile PDV <inicio>..<fim>" — extrai o fim.
  let ultimoPeriodoFim: string | null = null;
  if (ultimoBatch[0]?.originalFileName) {
    const match = ultimoBatch[0].originalFileName.match(/(\d{4}-\d{2}-\d{2})$/);
    if (match) ultimoPeriodoFim = match[1];
  }

  const primaryUltimaSync = ultimoBatch[0]?.createdAt ?? null;

  // Fallback: se nao achamos batch mas existem entries AGILE_PDV, usa
  // o updatedAt mais recente como referencia de ultima sync.
  let fallbackUltimaSync: Date | null = null;
  if (!primaryUltimaSync && Number(total[0]?.count ?? 0) > 0) {
    const ultimoEntry = await prisma.$queryRaw<Array<{ updatedAt: Date }>>`
      SELECT MAX("updatedAt") AS "updatedAt" FROM "RevenueEntry"
      WHERE "channel" = ${CHANNEL} AND "sourcePlatform" = ${SOURCE_PLATFORM} AND "status" <> 'CANCELLED'
    `;
    fallbackUltimaSync = ultimoEntry[0]?.updatedAt ?? null;
  }

  const ultimaSyncDate = primaryUltimaSync ?? fallbackUltimaSync;

  return {
    ultimaSyncEm: ultimaSyncDate ? ultimaSyncDate.toISOString() : null,
    ultimoBatchId: ultimoBatch[0]?.id ?? null,
    ultimoPeriodoFim,
    diasImportadosUltimoBatch: ultimoBatch[0]?.importedRows ?? 0,
    totalRegistrosSalaoAgile: Number(total[0]?.count ?? 0),
    agente: await obterSaudeAgenteOuNulo()
  };
}
