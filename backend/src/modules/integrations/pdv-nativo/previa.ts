// Prévia do faturamento do Shine PDV no ERP (docs/pdv/PLANO_INTEGRACAO_ERP.md, fase 1).
//
// Regras puras: o que SERIA gravado no Salão por dia e o que impede. Nada aqui lê nem grava banco.
// Turno sem conferência não mostra valor nenhum: quem vai contar o caixa não pode saber o esperado.
import { comoTexto, dinheiro, somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import { SOURCE_PLATFORM_PDV_NATIVO } from "../../monthly/revenue-channels.js";

const ORIGEM_AGILE = "AGILE_PDV";
export const JANELA_DA_SUSPEITA_EM_MINUTOS = 30;
const MINUTOS_DO_DIA = 24 * 60;

export type FormaDoPdv = "DINHEIRO" | "CREDITO" | "DEBITO" | "VALE_ALIMENTACAO" | "VALE_REFEICAO" | "PIX_ESTATICO" | "OUTRO";

export type NumerosDoTurno = {
  total: Dinheiro;
  taxaServico: Dinheiro;
  descontos: Dinheiro;
  cortesias: Dinheiro;
  contas: number;
  contasComPessoas: number;
  pessoas: number;
  /** Já líquidas do troco. */
  formas: Array<{ forma: FormaDoPdv; valor: Dinheiro }>;
  contasEmAberto: number;
};

export type LinhaDoSalao = { origem: string | null; bruto: string; servico: string; tickets: number };
export type Suspeita = { turno: number; valor: string; horaAgile: string | null; horaPdv: string };

export type DadosDoDiaDoPdv = {
  data: string;
  /** Dia de hoje em São Paulo: ainda pode receber venda ou o outro turno. */
  hoje: string;
  turnos: Array<{ numero: number; conferido: boolean; numeros: NumerosDoTurno }>;
  linhasSalao: LinhaDoSalao[];
  travado: boolean;
  /** Primeiro dia que conta como faturamento; null = ainda não configurado. */
  inicio: string | null;
  suspeitas: Suspeita[];
};

export type CodigoDoImpedimento =
  | "ANTES_DO_INICIO"
  | "DIA_EM_ANDAMENTO"
  | "TURNO_NAO_CONFERIDO"
  | "CONTA_ABERTA"
  | "PERIODO_TRAVADO"
  | "OUTRA_ORIGEM"
  | "VENDA_EM_DOIS_SISTEMAS";

/** `valor` vai à parte para a tela poder ocultá-lo como os outros valores. */
export type Achado = { codigo: CodigoDoImpedimento; gravidade: "IMPEDE" | "ATENCAO"; mensagem: string; valor?: string };
export type StatusDaPrevia = "PRONTO" | "ATENCAO" | "IMPEDIDO";

type Totais = { grossAmount: string; serviceAmount: string; tickets: number };
export type Proposta = Totais & {
  netAmount: string;
  discounts: string;
  peopleServed: number | null;
  cashAmount: string;
  pixAmount: string;
  debitAmount: string;
  creditAmount: string;
  voucherAmount: string;
};

export type DiaDaPrevia = {
  data: string;
  status: StatusDaPrevia;
  achados: Achado[];
  turnos: Array<{ numero: number; conferido: boolean; total: string | null; serviceAmount: string | null; tickets: number | null }>;
  /** null enquanto houver turno sem conferência. */
  proposta: Proposta | null;
  agile: Totais | null;
  /** Total do Salão se a proposta fosse gravada (outras linhas mais ela); null em dia impedido. */
  salaoDepois: Totais | null;
};

const CAMPO_DA_FORMA = {
  DINHEIRO: "cashAmount",
  PIX_ESTATICO: "pixAmount",
  DEBITO: "debitAmount",
  CREDITO: "creditAmount",
  VALE_ALIMENTACAO: "voucherAmount",
  VALE_REFEICAO: "voucherAmount",
  OUTRO: "voucherAmount",
} as const;

const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function proposta(turnos: NumerosDoTurno[]): Proposta {
  const soma = (de: (n: NumerosDoTurno) => Dinheiro) => somar(ZERO, ...turnos.map(de));
  const total = soma((n) => n.total);
  const servico = soma((n) => n.taxaServico);
  const doCampo = (campo: (typeof CAMPO_DA_FORMA)[FormaDoPdv]) =>
    comoTexto(somar(ZERO, ...turnos.flatMap((n) => n.formas.filter((f) => CAMPO_DA_FORMA[f.forma] === campo).map((f) => f.valor))));
  const comPessoas = turnos.reduce((s, n) => s + n.contasComPessoas, 0);

  return {
    grossAmount: comoTexto(total),
    serviceAmount: comoTexto(servico),
    netAmount: comoTexto(total.minus(servico)),
    discounts: comoTexto(soma((n) => n.descontos.plus(n.cortesias))),
    tickets: turnos.reduce((s, n) => s + n.contas, 0),
    peopleServed: comPessoas > 0 ? turnos.reduce((s, n) => s + n.pessoas, 0) : null,
    cashAmount: doCampo("cashAmount"),
    pixAmount: doCampo("pixAmount"),
    debitAmount: doCampo("debitAmount"),
    creditAmount: doCampo("creditAmount"),
    voucherAmount: doCampo("voucherAmount"),
  };
}

function somaDasLinhas(linhas: LinhaDoSalao[]): Totais {
  return {
    grossAmount: comoTexto(somar(ZERO, ...linhas.map((l) => l.bruto))),
    serviceAmount: comoTexto(somar(ZERO, ...linhas.map((l) => l.servico))),
    tickets: linhas.reduce((s, l) => s + l.tickets, 0),
  };
}

function achadosDoDia(dia: DadosDoDiaDoPdv): Achado[] {
  const impede = (codigo: CodigoDoImpedimento, mensagem: string): Achado => ({ codigo, gravidade: "IMPEDE", mensagem });
  const achados: Achado[] = [];

  if (dia.inicio && dia.data < dia.inicio) achados.push(impede("ANTES_DO_INICIO", "Antes do primeiro dia de operação configurado: é teste e não conta."));
  const semConferencia = dia.turnos.filter((t) => !t.conferido).map((t) => `${t.numero}º`);
  if (semConferencia.length > 0) achados.push(impede("TURNO_NAO_CONFERIDO", `Falta conferir o ${semConferencia.join(" e o ")} turno.`));
  const abertas = dia.turnos.reduce((s, t) => s + t.numeros.contasEmAberto, 0);
  if (abertas > 0) achados.push(impede("CONTA_ABERTA", `${contar(abertas, "conta ainda aberta", "contas ainda abertas")} no PDV.`));
  if (dia.data >= dia.hoje) achados.push({ codigo: "DIA_EM_ANDAMENTO", gravidade: "ATENCAO", mensagem: "O dia ainda está em andamento: pode faltar venda ou turno." });
  if (dia.travado) achados.push(impede("PERIODO_TRAVADO", "Período fechado ou mês travado no ERP."));
  const outras = dia.linhasSalao.filter((l) => l.origem !== ORIGEM_AGILE && l.origem !== SOURCE_PLATFORM_PDV_NATIVO);
  if (outras.length > 0) achados.push(impede("OUTRA_ORIGEM", `Há lançamento de Salão de outra origem (${outras.map((l) => l.origem ?? "sem origem").join(", ")}).`));

  const conferidos = new Set(dia.turnos.filter((t) => t.conferido).map((t) => t.numero));
  for (const s of dia.suspeitas.filter((x) => conferidos.has(x.turno))) {
    const horas = s.horaAgile ? `Agile ${s.horaAgile}, PDV ${s.horaPdv}` : `PDV ${s.horaPdv}; o Agile não informou a hora`;
    achados.push({ codigo: "VENDA_EM_DOIS_SISTEMAS", gravidade: "ATENCAO", mensagem: `Confira se uma venda do ${s.turno}º turno está nos dois sistemas (${horas}).`, valor: s.valor });
  }
  return achados;
}

export function montarDia(dia: DadosDoDiaDoPdv): DiaDaPrevia {
  const achados = achadosDoDia(dia);
  const completo = dia.turnos.every((t) => t.conferido);
  const nova = completo ? proposta(dia.turnos.map((t) => t.numeros)) : null;
  const doAgile = dia.linhasSalao.filter((l) => l.origem === ORIGEM_AGILE);
  // A linha nativa que já existir seria substituída: não entra na soma.
  const mantidas = dia.linhasSalao.filter((l) => l.origem !== SOURCE_PLATFORM_PDV_NATIVO);

  let status: StatusDaPrevia = "PRONTO";
  if (achados.some((a) => a.gravidade === "IMPEDE")) status = "IMPEDIDO";
  else if (achados.length > 0) status = "ATENCAO";

  return {
    data: dia.data,
    status,
    achados,
    turnos: dia.turnos.map((t) =>
      t.conferido
        ? { numero: t.numero, conferido: true, total: comoTexto(t.numeros.total), serviceAmount: comoTexto(t.numeros.taxaServico), tickets: t.numeros.contas }
        : { numero: t.numero, conferido: false, total: null, serviceAmount: null, tickets: null },
    ),
    proposta: nova,
    agile: doAgile.length > 0 ? somaDasLinhas(doAgile) : null,
    salaoDepois: nova && status !== "IMPEDIDO"
      ? somaDasLinhas([...mantidas, { origem: SOURCE_PLATFORM_PDV_NATIVO, bruto: nova.grossAmount, servico: nova.serviceAmount, tickets: nova.tickets }])
      : null,
  };
}

/** 1 = almoço, 2 = jantar. O Agile grava o nome do turno; o PDV, o número. */
function numeroDoTurno(nome: string): number | null {
  const norm = nome.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toUpperCase();
  if (norm.startsWith("ALMOC")) return 1;
  if (norm.startsWith("JANTAR") || norm.startsWith("NOITE")) return 2;
  return null;
}

const emMinutos = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
function distancia(a: string, b: string) {
  const d = Math.abs(emMinutos(a) - emMinutos(b));
  return Math.min(d, MINUTOS_DO_DIA - d);
}

/**
 * Heurística para R3 (a mesma venda nos dois sistemas): mesmo total, mesmo turno e horários próximos.
 * Só aponta; quem decide é a pessoa. Cada venda do Agile casa com uma conta só, a de hora mais próxima.
 */
export function suspeitasDeVendaDupla(
  contas: Array<{ turno: number; total: Dinheiro; hora: string }>,
  vendas: Array<{ turno: string; total: string; hora: string | null }>,
): Suspeita[] {
  // Os pares mais próximos primeiro: assim o resultado não depende da ordem em que as vendas vieram.
  const pares = contas.flatMap((conta, c) =>
    vendas.flatMap((venda, v) => {
      if (numeroDoTurno(venda.turno) !== conta.turno || !dinheiro(venda.total).equals(conta.total)) return [];
      // Venda sem hora ainda é suspeita, mas fica por último.
      const minutos = venda.hora === null ? JANELA_DA_SUSPEITA_EM_MINUTOS : distancia(venda.hora, conta.hora);
      return minutos <= JANELA_DA_SUSPEITA_EM_MINUTOS ? [{ c, v, minutos }] : [];
    }),
  );
  const contasUsadas = new Set<number>();
  const vendasUsadas = new Set<number>();
  const casados: Array<{ c: number; v: number }> = [];
  for (const par of [...pares].sort((a, b) => a.minutos - b.minutos || a.c - b.c)) {
    if (contasUsadas.has(par.c) || vendasUsadas.has(par.v)) continue;
    contasUsadas.add(par.c);
    vendasUsadas.add(par.v);
    casados.push(par);
  }
  return casados
    .sort((a, b) => a.c - b.c)
    .map(({ c, v }) => ({ turno: contas[c].turno, valor: comoTexto(contas[c].total), horaAgile: vendas[v].hora, horaPdv: contas[c].hora }));
}
