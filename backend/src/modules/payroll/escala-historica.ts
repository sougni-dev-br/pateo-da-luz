// Escala histórica de um funcionário, dia a dia — regras puras (sem banco).
//
// A escala guarda só as exceções (folga, falta, atestado…); dia sem marca é trabalho presumido. Para
// comprovar o que aconteceu (conferência de folha, disputa trabalhista) cada dia precisa dizer o que foi
// E de onde vem a informação — uma folga lançada na escala vale diferente de um "presumido".
//
// Ordem de precedência de um dia:
//   fora do vínculo (antes da admissão / depois do desligamento)
//   > marca da Escala > férias (folha, depois programação) > ponto (batidas ou abono) > presumido / sem registro
//
// "Presumido" só vale em mês em que a pessoa tem alguma marca (escala ou ponto): mês que ninguém montou
// é "sem registro", nunca "trabalhou" — tratar como trabalhado afirmaria o que ninguém registrou.

export type Situacao =
  | "TRABALHOU" | "FOLGA" | "FOLGA_FERIADO" | "FOLGA_BANCO_HORAS" | "ATESTADO" | "FALTA" | "FERIAS" | "AFASTAMENTO"
  | "ABONO" | "ANTES_ADMISSAO" | "APOS_DESLIGAMENTO" | "SEM_REGISTRO";

export type Origem =
  | "ESCALA" | "FERIAS_FOLHA" | "FERIAS_PROGRAMACAO" | "PONTO_RELOGIO" | "PONTO_PAPEL" | "PRESUMIDO" | "SNAPSHOT" | "NENHUMA";

export type MarcaEscala = { date: string; type: string };
export type DiaPonto = { date: string; origem: "PAPEL" | "RELOGIO"; marcacoes: string[]; abonoMin: number };
export type IntervaloFerias = { inicio: string; fim: string; origem: "FOLHA" | "PROGRAMACAO" };
/** Dia gravado no desligamento (fase de snapshot): vence tudo, é a fotografia imutável. */
export type DiaSnapshot = { date: string; situacao: string; notes?: string | null };

export type EntradaEscalaHistorica = {
  from: string;
  to: string;
  admissao: string | null;
  desligamento: string | null;
  marcas: MarcaEscala[];
  ponto: DiaPonto[];
  ferias: IntervaloFerias[];
  snapshot?: DiaSnapshot[];
  feriados?: Map<string, string>;
};

export type DiaHistorico = {
  date: string;
  diaSemana: number;
  situacao: Situacao;
  origem: Origem;
  feriado: string | null;
  diaDoDesligamento: boolean;
  /** Ponto com batida num dia que a Escala marca como não trabalhado (ou o inverso): quem confere decide. */
  divergencia: string | null;
};

export type ResumoHistorico = Record<Situacao, number> & { total: number };

const DIA_MS = 86_400_000;
const NAO_TRABALHADO: ReadonlySet<string> = new Set(["FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "FALTA", "ATESTADO", "FERIAS", "AFASTAMENTO"]);
const SITUACOES_VALIDAS: ReadonlySet<string> = new Set([
  "TRABALHOU", "FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "ATESTADO", "FALTA", "FERIAS", "AFASTAMENTO", "ABONO",
]);

/** TURNO e EVENTO são dias trabalhados lançados na escala; os demais tipos valem por si. */
export function situacaoDoTipo(tipo: string): Situacao | null {
  if (tipo === "TURNO" || tipo === "EVENTO") return "TRABALHOU";
  return SITUACOES_VALIDAS.has(tipo) ? (tipo as Situacao) : null;
}

export const SITUACOES_ROTULO: Record<Situacao, string> = {
  TRABALHOU: "Trabalhou",
  FOLGA: "Folga",
  FOLGA_FERIADO: "Folga de feriado",
  FOLGA_BANCO_HORAS: "Folga (banco de horas)",
  ATESTADO: "Atestado",
  FALTA: "Falta",
  FERIAS: "Férias",
  AFASTAMENTO: "Afastamento",
  ABONO: "Abono de horas",
  ANTES_ADMISSAO: "Antes da admissão",
  APOS_DESLIGAMENTO: "Após o desligamento",
  SEM_REGISTRO: "Sem registro",
};

export const ORIGEM_ROTULO: Record<Origem, string> = {
  ESCALA: "Escala do ERP",
  FERIAS_FOLHA: "Férias lançadas na folha",
  FERIAS_PROGRAMACAO: "Férias programadas (RH)",
  PONTO_RELOGIO: "Ponto eletrônico",
  PONTO_PAPEL: "Cartão de ponto de papel",
  PRESUMIDO: "Presumido (dia sem marca em mês com escala)",
  SNAPSHOT: "Registro gravado no desligamento",
  NENHUMA: "Sem dado",
};

const mesDe = (iso: string) => iso.slice(0, 7);

export function intervaloDeDias(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DIA_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export function montarEscalaHistorica(e: EntradaEscalaHistorica): { dias: DiaHistorico[]; resumo: ResumoHistorico } {
  const marcaPorDia = new Map(e.marcas.map((m) => [m.date, m.type]));
  const pontoPorDia = new Map(e.ponto.map((p) => [p.date, p]));
  const snapshotPorDia = new Map((e.snapshot ?? []).map((s) => [s.date, s]));
  const mesesComDado = new Set<string>([...e.marcas.map((m) => mesDe(m.date)), ...e.ponto.map((p) => mesDe(p.date)), ...(e.snapshot ?? []).map((s) => mesDe(s.date))]);
  const feriasDoDia = (iso: string) => {
    const doDia = e.ferias.filter((f) => f.inicio <= iso && iso <= f.fim);
    return doDia.find((f) => f.origem === "FOLHA") ?? doDia[0] ?? null;
  };

  const dias: DiaHistorico[] = intervaloDeDias(e.from, e.to).map((date) => {
    const base = {
      date,
      diaSemana: new Date(`${date}T00:00:00Z`).getUTCDay(),
      feriado: e.feriados?.get(date) ?? null,
      diaDoDesligamento: e.desligamento === date,
      divergencia: null as string | null,
    };
    const dia = (situacao: Situacao, origem: Origem, divergencia: string | null = null): DiaHistorico => ({ ...base, situacao, origem, divergencia });

    if (e.admissao && date < e.admissao) return dia("ANTES_ADMISSAO", "NENHUMA");
    if (e.desligamento && date > e.desligamento) return dia("APOS_DESLIGAMENTO", "NENHUMA");

    const foto = snapshotPorDia.get(date);
    if (foto) return dia(situacaoDoTipo(foto.situacao) ?? "SEM_REGISTRO", "SNAPSHOT");

    const ponto = pontoPorDia.get(date);
    const batidas = !!ponto && ponto.marcacoes.length > 0;
    const pontoOrigem: Origem = ponto?.origem === "RELOGIO" ? "PONTO_RELOGIO" : "PONTO_PAPEL";

    const tipo = marcaPorDia.get(date);
    const daMarca = tipo ? situacaoDoTipo(tipo) : null;
    if (daMarca) {
      const diverge = batidas && NAO_TRABALHADO.has(daMarca) ? `Escala marca ${SITUACOES_ROTULO[daMarca].toLowerCase()}, mas o ponto tem batidas` : null;
      return dia(daMarca, "ESCALA", diverge);
    }

    const ferias = feriasDoDia(date);
    if (ferias) return dia("FERIAS", ferias.origem === "FOLHA" ? "FERIAS_FOLHA" : "FERIAS_PROGRAMACAO");

    if (batidas) return dia("TRABALHOU", pontoOrigem);
    if (ponto && ponto.abonoMin > 0) return dia("ABONO", pontoOrigem);

    return mesesComDado.has(mesDe(date)) ? dia("TRABALHOU", "PRESUMIDO") : dia("SEM_REGISTRO", "NENHUMA");
  });

  return { dias, resumo: resumir(dias) };
}

export function resumir(dias: DiaHistorico[]): ResumoHistorico {
  const resumo = Object.fromEntries(Object.keys(SITUACOES_ROTULO).map((s) => [s, 0])) as Record<Situacao, number>;
  for (const d of dias) resumo[d.situacao] += 1;
  return { ...resumo, total: dias.length };
}

const aspas = (v: string) => `"${v.replace(/"/g, '""')}"`;

/** CSV (separador ";" para abrir direto no Excel em português), com BOM. */
export function escalaHistoricaCsv(nome: string, dias: DiaHistorico[]): string {
  const DOW = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const linhas = [["Funcionário", "Data", "Dia", "Situação", "Origem do dado", "Feriado", "Observação"].map(aspas).join(";")];
  for (const d of dias) {
    const [a, m, dd] = d.date.split("-");
    const obs = [d.diaDoDesligamento ? "Dia do desligamento" : "", d.divergencia ?? ""].filter(Boolean).join("; ");
    linhas.push([nome, `${dd}/${m}/${a}`, DOW[d.diaSemana], SITUACOES_ROTULO[d.situacao], ORIGEM_ROTULO[d.origem], d.feriado ?? "", obs].map(aspas).join(";"));
  }
  return `﻿${linhas.join("\r\n")}\r\n`;
}
