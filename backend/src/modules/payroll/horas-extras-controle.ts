// Controle das horas extras do mês: compara o que o Ponto apurou com a lista de pagamento (apuração da gorjeta)
// e com o extrato da folha do contador, e acompanha a idade do crédito no banco de horas. Funções puras.

/** Prazo para compensar o banco por acordo individual (CLT, art. 59, §5º). */
export const PRAZO_DO_BANCO_MESES = 6;

export interface Horas {
  extraMin: number;
  noturnoMin: number;
}

export interface RubricaExtrato {
  descricao: string;
  tipo: string;
  referencia: number | null;
}

/** A referência do extrato vem como horas.minutos: 24.27 = 24h27. */
export function minutosDaReferencia(referencia: number | null): number {
  if (referencia == null || referencia <= 0) return 0;
  const centesimos = Math.round(referencia * 100);
  return Math.floor(centesimos / 100) * 60 + (centesimos % 100);
}

// Só o começo da descrição: reflexos no DSR e acertos de "HORAS EXTRAS MES ANTERIOR" não são horas do mês.
const E_HORA_EXTRA = /^HORA EXTRA\b/i;
const E_NOTURNO = /^ADICIONAL NOTURNO\b/i;

export function rubricasDeHoras(rubricas: readonly RubricaExtrato[]): Horas {
  const soma = (teste: RegExp) => rubricas
    .filter((r) => r.tipo === "P" && teste.test(r.descricao.trim()))
    .reduce((total, r) => total + minutosDaReferencia(r.referencia), 0);
  return { extraMin: soma(E_HORA_EXTRA), noturnoMin: soma(E_NOTURNO) };
}

export interface PessoaDoExtrato {
  employeeId: string | null;
  nome: string;
  empresa: string;
  cnpj: string | null;
  matricula: string;
  importadoEm: string;
  rubricas: RubricaExtrato[];
}

/** O mesmo extrato pode ser reimportado: por CNPJ e matrícula vale a importação mais recente. */
export function extratosVigentes<T extends PessoaDoExtrato>(pessoas: readonly T[]): T[] {
  const chave = (p: T) => `${p.cnpj?.replace(/\D/g, "") || p.empresa.trim().toUpperCase()}|${p.matricula.replace(/^0+/, "")}`;
  const vistas = new Map<string, T>();
  for (const p of [...pessoas].sort((a, b) => b.importadoEm.localeCompare(a.importadoEm))) {
    if (!vistas.has(chave(p))) vistas.set(chave(p), p);
  }
  return [...vistas.values()];
}

export type Situacao = "CONFERE" | "DIVERGE" | "CONFERIR" | "AGUARDANDO_EXTRATO" | "AGUARDANDO_LISTA" | "PONTO_ABERTO" | "SEM_HORAS";

export interface EntradaControle {
  clt: boolean;
  /** null = a pessoa não tem Ponto no mês (antes do módulo, ou não bate ponto). */
  ponto: (Horas & { fechado: boolean }) | null;
  /** null = não está na apuração do mês. Com a apuração aberta os números ainda não valem. */
  lista: (Horas & { fechada: boolean }) | null;
  /** A apuração da gorjeta do mês está fechada. */
  listaFechada: boolean;
  /** Há extrato mensal importado da empresa da pessoa. */
  haExtratoDoMes: boolean;
  /** null = a pessoa não aparece no extrato do mês. */
  extrato: Horas | null;
  /** O que impede dar como conferido só pelos números (desligamento, registro no meio do mês). */
  atencao: readonly string[];
}

const hhmm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
const temHoras = (h: Horas | null) => h !== null && h.extraMin + h.noturnoMin > 0;
const ZERO: Horas = { extraMin: 0, noturnoMin: 0 };

function diferencas(onde: string, achado: Horas, esperado: Horas): string[] {
  const campos = [["hora extra", "extraMin"], ["adicional noturno", "noturnoMin"]] as const;
  return campos
    .filter(([, campo]) => achado[campo] !== esperado[campo])
    .map(([nome, campo]) => `${onde}: ${nome} ${hhmm(achado[campo])}, esperado ${hhmm(esperado[campo])}.`);
}

export function situacaoDaPessoa(e: EntradaControle): { situacao: Situacao; motivos: string[] } {
  const so = (situacao: Situacao) => ({ situacao, motivos: [] as string[] });
  // Ponto aberto (inclusive reaberto para corrigir) ainda pode mudar: nada é dado como conferido.
  if (e.ponto && !e.ponto.fechado) return so("PONTO_ABERTO");
  const listaValida = e.lista?.fechada ? e.lista : null;

  // Quem manda é o Ponto fechado; sem ele (meses anteriores ao módulo) vale o que foi digitado na lista, ou o extrato.
  const esperado: Horas = e.ponto ?? listaValida ?? e.extrato ?? ZERO;
  if (!temHoras(esperado) && !temHoras(listaValida) && !temHoras(e.extrato)) return so("SEM_HORAS");

  const motivos = [
    ...(listaValida ? diferencas("Lista de pagamento", listaValida, esperado) : []),
    ...(e.clt && e.haExtratoDoMes ? diferencas("Extrato da folha", e.extrato ?? ZERO, esperado) : []),
    ...(!e.clt && !listaValida && e.listaFechada ? ["Tem horas e não está na lista de pagamento do mês."] : []),
  ];
  if (motivos.length > 0) return { situacao: "DIVERGE", motivos: [...motivos, ...e.atencao] };
  if (!listaValida && !e.listaFechada && (!e.clt || e.lista)) return so("AGUARDANDO_LISTA");
  if (e.clt && !e.haExtratoDoMes) return so("AGUARDANDO_EXTRATO");
  if (e.atencao.length > 0) return { situacao: "CONFERIR", motivos: [...e.atencao] };
  return so("CONFERE");
}

export interface MesDoBanco {
  year: number;
  month: number;
  saldoInicialMin: number;
  saldoFinalMin: number;
  /** Atrasos e folgas tiradas do banco no mês: consomem o crédito mais antigo. */
  debitoMin: number;
}

export interface LoteDoBanco {
  year: number;
  month: number;
  minutos: number;
}

const mesAntes = (year: number, month: number) => (month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 });

function consumir(lotes: readonly LoteDoBanco[], minutos: number): LoteDoBanco[] {
  let falta = Math.max(0, minutos);
  return lotes.flatMap((l) => {
    const tirado = Math.min(falta, l.minutos);
    falta -= tirado;
    return l.minutos > tirado ? [{ ...l, minutos: l.minutos - tirado }] : [];
  });
}

// Ajusta os lotes ao saldo do fim do mês: o que cresceu é crédito do mês; o que diminuiu sai do mais antigo.
function ajustar(lotes: readonly LoteDoBanco[], quando: { year: number; month: number }, saldoMin: number): LoteDoBanco[] {
  const alvo = Math.max(0, saldoMin);
  const atual = lotes.reduce((s, l) => s + l.minutos, 0);
  if (alvo > atual) return [...lotes, { year: quando.year, month: quando.month, minutos: alvo - atual }];
  return consumir(lotes, atual - alvo);
}

/** Crédito que a pessoa ainda tem no banco, separado pelo mês em que nasceu (mais antigo primeiro). */
export function lotesDoBanco(meses: readonly MesDoBanco[]): LoteDoBanco[] {
  const ordem = [...meses].sort((a, b) => a.year - b.year || a.month - b.month);
  if (ordem.length === 0) return [];
  const primeiro = ordem[0];
  const inicial = ajustar([], mesAntes(primeiro.year, primeiro.month), primeiro.saldoInicialMin);
  return ordem.reduce((lotes, m) => ajustar(consumir(lotes, m.debitoMin), m, m.saldoFinalMin), inicial);
}

/** Último dia do mês, PRAZO_DO_BANCO_MESES depois do mês do crédito (AAAA-MM-DD). */
export function vencimentoDoLote(lote: { year: number; month: number }): string {
  return new Date(Date.UTC(lote.year, lote.month + PRAZO_DO_BANCO_MESES, 0)).toISOString().slice(0, 10);
}
