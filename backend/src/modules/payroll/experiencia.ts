// Regras do contrato de experiência (CLT art. 445, parágrafo único, e 451): até 90 dias, com uma única
// prorrogação. Passado o último prazo com a pessoa trabalhando, o contrato vira por prazo indeterminado.
// Só vale para quem tem a data de registro em carteira no cadastro.
import { z } from "zod";
import { holidaysForYear } from "./holidays.js";

export const MAXIMO_DIAS = 90;
export const PADRAO = { dias1: 45, dias2: 45 } as const;
// Lembretes pedidos pelo dono: 1 mês, 15 dias e 7 dias antes do último dia para decidir.
export const ANTECEDENCIA_DIAS = 30;
const SEGUNDO_LEMBRETE_DIAS = 15;
const ULTIMO_LEMBRETE_DIAS = 7;
const AVISAR_VENCIDO_ATE_DIAS = 7;
const DIA_MS = 24 * 60 * 60 * 1000;

export const DECISOES = ["PRORROGAR", "EFETIVAR", "ENCERRAR"] as const;
export type Decisao = (typeof DECISOES)[number];
export type Etapa = 1 | 2;

export type Situacao = "EM_ANDAMENTO" | "DECIDIR" | "VENCIDO" | "EFETIVADO" | "ENCERRAR" | "DESLIGADO" | "DISPENSADO" | "INDETERMINADO";

const data = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const diasEntre = (de: string, ate: string) => Math.round((data(ate).getTime() - data(de).getTime()) / DIA_MS);

/** Último dia de um período de `dias` dias que começa em `inicio` (o primeiro dia conta). */
export const somarDias = (inicio: string, dias: number) => iso(new Date(data(inicio).getTime() + (dias - 1) * DIA_MS));

/** Fim em sábado, domingo ou feriado: a decisão precisa sair no dia útil anterior. */
export function decidirAte(fim: string): string {
  let dia = data(fim);
  while (dia.getUTCDay() === 0 || dia.getUTCDay() === 6 || holidaysForYear(dia.getUTCFullYear()).has(iso(dia).slice(5))) {
    dia = new Date(dia.getTime() - DIA_MS);
  }
  return iso(dia);
}

export type EntradaDaSituacao = {
  inicio: string;
  dias1: number;
  dias2: number;
  hoje: string;
  decisoes: Partial<Record<Etapa, Decisao | null>>;
  desligamento: string | null;
  dispensado: boolean;
};

export function situacaoDoContrato(e: EntradaDaSituacao) {
  const fim1 = somarDias(e.inicio, e.dias1);
  const fim2 = e.dias2 > 0 ? somarDias(e.inicio, e.dias1 + e.dias2) : null;
  // Passou o primeiro período e ninguém disse nada (a pessoa segue trabalhando): vale a prorrogação e o prazo
  // que resta é o último. Só a decisão de não continuar segura a etapa 1; decidida antes do fim, ainda dá para voltar atrás.
  const naSegunda = fim2 !== null && e.decisoes[1] !== "ENCERRAR" && (e.hoje > fim1 || Boolean(e.decisoes[2]));
  const etapa: Etapa = naSegunda ? 2 : 1;
  const fim = naSegunda ? fim2 : fim1;
  const limite = decidirAte(fim);
  // "Prorrogar" registrado num contrato que ficou sem prorrogação não decide nada: os lembretes continuam.
  const gravada = e.decisoes[etapa] ?? null;
  const decisao = gravada === "PRORROGAR" && fim2 === null ? null : gravada;

  const situacao: Situacao = e.dispensado ? "DISPENSADO"
    : e.desligamento ? "DESLIGADO"
    : decisao === "EFETIVAR" ? "EFETIVADO"
    // "Não continuar" sem rescisão lançada até o fim é falha a corrigir; sem decisão nenhuma, o contrato virou
    // por prazo indeterminado (CLT art. 451).
    : e.hoje > fim ? (decisao === "ENCERRAR" ? "VENCIDO" : "INDETERMINADO")
    : decisao === "ENCERRAR" ? "ENCERRAR"
    : decisao === "PRORROGAR" ? "EM_ANDAMENTO"
    : diasEntre(e.hoje, limite) <= ANTECEDENCIA_DIAS ? "DECIDIR"
    : "EM_ANDAMENTO";

  return { situacao, etapa, decisao, fim, fim1, fim2, decidirAte: limite, diasRestantes: diasEntre(e.hoje, fim) };
}

export type SituacaoCalculada = ReturnType<typeof situacaoDoContrato>;

/** O próximo prazo que ainda dá para cumprir; `null` quando só resta consultar. */
export function proximoPrazo(s: SituacaoCalculada, hoje: string) {
  if (s.situacao === "DISPENSADO" || s.situacao === "DESLIGADO" || s.situacao === "EFETIVADO" || s.situacao === "INDETERMINADO") return null;
  if (s.fim < hoje) return null;
  // Prorrogação já decidida: o prazo do primeiro período está cumprido, só falta o documento estar assinado até o fim dele.
  const prorrogada = s.etapa === 1 && s.decisao === "PRORROGAR" && s.fim2 !== null;
  const data = prorrogada ? s.fim2! : s.fim;
  const etapa: Etapa = prorrogada ? 2 : s.etapa;
  const limite = decidirAte(data);
  return {
    data, etapa, decidirAte: limite, faltam: diasEntre(hoje, limite),
    // Depois deste não há outro.
    ultimo: etapa === 2 || s.fim2 === null,
    // O prazo seguinte, se a pessoa continuar.
    depois: etapa === 1 && s.decisao !== "ENCERRAR" ? s.fim2 : null,
    assinarAte: prorrogada ? s.fim1 : null,
  };
}

export type Desfecho = { texto: string; rescisao: "LANCADA" | "PENDENTE" | null };

const dm = (d: string) => d.split("-").reverse().join("/");

/** O que aconteceu com quem não tem mais prazo: saiu (e se a rescisão foi lançada) ou ficou. */
export function desfechoDo(i: {
  situacao: Situacao; desligamento: string | null; fim1: string; fim2: string | null; motivo: string | null; rescisaoLancada: boolean;
}): Desfecho | null {
  const fimFinal = i.fim2 ?? i.fim1;
  if (i.situacao === "INDETERMINADO") return { texto: `Passou do último prazo (${dm(fimFinal)}) sem rescisão: o contrato virou por prazo indeterminado.`, rescisao: null };
  if (i.situacao === "EFETIVADO") return { texto: "Decidido que fica na equipe.", rescisao: null };
  if (i.situacao === "DISPENSADO") return { texto: "Sem contrato de experiência.", rescisao: null };
  if (i.situacao !== "DESLIGADO" || !i.desligamento) return null;
  const saiu = i.desligamento;
  const quando = saiu >= decidirAte(fimFinal) && saiu <= fimFinal ? "no fim do contrato"
    : saiu > fimFinal ? "depois do fim do contrato, já por prazo indeterminado"
    : i.fim2 && saiu >= decidirAte(i.fim1) && saiu <= i.fim1 ? "no fim do primeiro período"
    : i.fim2 && saiu < i.fim1 ? "durante o primeiro período, antes do fim"
    : i.fim2 ? "durante a prorrogação, antes do fim"
    : "durante o contrato, antes do fim";
  const motivo = i.motivo?.trim() ? ` Motivo: ${i.motivo.trim()}.` : "";
  return { texto: `Saiu em ${dm(saiu)}, ${quando}.${motivo}`, rescisao: i.rescisaoLancada ? "LANCADA" : "PENDENTE" };
}

export type Marco = "30" | "15" | "7" | "0" | "vencido";

const marcoDe = (faltam: number): Marco =>
  faltam <= 0 ? "0" : faltam <= ULTIMO_LEMBRETE_DIAS ? "7" : faltam <= SEGUNDO_LEMBRETE_DIAS ? "15" : "30";

/** Qual aviso cabe hoje. Cada marco é enviado uma vez só (chave no aviso). */
export function marcoDoAviso(s: SituacaoCalculada, hoje: string): Marco | null {
  if (s.situacao === "VENCIDO" || s.situacao === "INDETERMINADO") return diasEntre(s.fim, hoje) <= AVISAR_VENCIDO_ATE_DIAS ? "vencido" : null;
  const faltam = diasEntre(hoje, s.decidirAte);
  // Decidido não continuar: lembra da rescisão perto do fim.
  if (s.situacao === "ENCERRAR") return faltam > ULTIMO_LEMBRETE_DIAS ? null : marcoDe(faltam);
  return s.situacao === "DECIDIR" ? marcoDe(faltam) : null;
}

/** Estimativa do art. 479: desligar antes do fim paga metade dos salários dos dias que faltam. */
export function indenizacaoAntecipada(salario: number | null, diasRestantes: number): number | null {
  if (!salario || diasRestantes <= 0) return null;
  return Math.round((salario / 30) * diasRestantes * 50) / 100;
}

const diaValido = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.").refine((v) => {
  const d = data(v);
  return !Number.isNaN(d.getTime()) && iso(d) === v;
}, "Data inválida.");

export const contratoSchema = z.object({
  inicio: diaValido,
  dias1: z.number().int().min(1, "O primeiro período precisa de pelo menos 1 dia.").max(MAXIMO_DIAS),
  dias2: z.number().int().min(0).max(MAXIMO_DIAS - 1),
  dispensado: z.boolean().optional(),
  observacao: z.string().trim().max(500).nullish(),
}).refine((c) => c.dias1 + c.dias2 <= MAXIMO_DIAS, { message: `A experiência não pode passar de ${MAXIMO_DIAS} dias no total.` });

const nota = z.number().int().min(1).max(5).nullish();

export const avaliacaoSchema = z.object({
  pontualidade: nota,
  qualidade: nota,
  equipe: nota,
  postura: nota,
  comentario: z.string().trim().max(1000).nullish(),
  decisao: z.enum(DECISOES).nullish(),
}).refine((a) => a.decisao !== "ENCERRAR" || (a.comentario?.length ?? 0) >= 5, { message: "Para não continuar, escreva o motivo." });
