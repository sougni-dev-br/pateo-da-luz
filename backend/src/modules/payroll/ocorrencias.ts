// Regras puras das ocorrências de funcionários (validação e resumo). Rotas em ocorrencias.routes.ts.
import { z } from "zod";
import { diaIsoValido } from "./brinde.js";

export const PONTOS_MAXIMOS = 100;

const pontosSchema = z.number().positive("Os pontos precisam ser maiores que zero.").max(PONTOS_MAXIMOS, `No máximo ${PONTOS_MAXIMOS} pontos.`)
  .transform((v) => Math.round(v * 100) / 100);
const textoOpcional = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const tipoSchema = z.object({
  nome: z.string().trim().min(2, "Informe o nome do tipo.").max(80),
  pontos: pontosSchema,
  ativo: z.boolean().optional(),
});

export const ocorrenciaSchema = z.object({
  employeeId: z.string().min(1, "Escolha o funcionário."),
  tipoId: z.string().min(1, "Escolha o tipo da ocorrência."),
  data: z.string().refine(diaIsoValido, "Data inválida."),
  descricao: z.string().trim().min(3, "Descreva o que aconteceu.").max(500),
  // Vazio = pontos do tipo.
  pontos: pontosSchema.nullish(),
  motivoPontos: textoOpcional(300),
});

export const cancelarSchema = z.object({
  motivo: z.string().trim().min(5, "Informe o motivo do cancelamento (mínimo 5 letras).").max(300),
});

export type DadosOcorrencia = z.infer<typeof ocorrenciaSchema>;

/**
 * Pontos que a ocorrência desconta: os do tipo, ou outro valor com motivo obrigatório.
 * Devolve erro em texto quando o valor diferente vem sem motivo. Na correção (`jaGravado`, mesmo
 * tipo), manter os pontos já gravados não pede motivo novo: o tipo pode ter mudado de valor depois.
 */
export function pontosDaOcorrencia(
  dados: Pick<DadosOcorrencia, "pontos" | "motivoPontos">, pontosDoTipo: number,
  jaGravado?: { pontos: number; motivoPontos: string | null },
): { pontos: number; motivoPontos: string | null } | { erro: string } {
  const pontos = dados.pontos ?? pontosDoTipo;
  if (pontos === pontosDoTipo) return { pontos, motivoPontos: null };
  if (jaGravado && pontos === jaGravado.pontos && !dados.motivoPontos) return { pontos, motivoPontos: jaGravado.motivoPontos };
  if (!dados.motivoPontos || dados.motivoPontos.length < 5) {
    return { erro: `O tipo desconta ${pontosDoTipo} pts. Para usar ${pontos} pts, explique o motivo.` };
  }
  return { pontos, motivoPontos: dados.motivoPontos };
}

/** Competência da gorjeta (ciclo 26→25) de um dia ISO: do dia 26 em diante já é o mês seguinte. */
export function competenciaDoDia(iso: string): { ano: number; mes: number } {
  const [a, m, d] = iso.split("-").map(Number);
  if (d < 26) return { ano: a, mes: m };
  return m === 12 ? { ano: a + 1, mes: 1 } : { ano: a, mes: m + 1 };
}

export type ResumoPessoa = { employeeId: string; quantidade: number; pontos: number };

/** Quantidade e pontos por pessoa, sem contar as canceladas; mais pontos primeiro. */
export function resumirPorPessoa(lista: ReadonlyArray<{ employeeId: string; pontos: number; cancelada: boolean }>): ResumoPessoa[] {
  const mapa = new Map<string, ResumoPessoa>();
  for (const o of lista) {
    if (o.cancelada) continue;
    const atual = mapa.get(o.employeeId) ?? { employeeId: o.employeeId, quantidade: 0, pontos: 0 };
    mapa.set(o.employeeId, { ...atual, quantidade: atual.quantidade + 1, pontos: Math.round((atual.pontos + o.pontos) * 100) / 100 });
  }
  return [...mapa.values()].sort((x, y) => y.pontos - x.pontos || y.quantidade - x.quantidade);
}

// ─── Ocorrência em R$ (cobrança errada dividida entre pessoas) ─────────────────
// Cada parte vira uma cobrança errada (TipCobrancaErrada) da pessoa: o desconto em parcelas,
// com o teto do período, é o mesmo da tela Gorjeta → Vales → Cobranças erradas.

export const COBRANCA_VALOR_MAXIMO = 100_000;
const centavos = (v: number) => Math.round(v * 100);
const temAteDuasCasas = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

export const cobrancaSchema = z.object({
  data: z.string().refine(diaIsoValido, "Data inválida."),
  descricao: z.string().trim().min(3, "Descreva o que foi cobrado errado (item, quantidade).").max(160),
  referencia: textoOpcional(60),
  valorTotal: z.number().positive("O valor precisa ser maior que zero.").max(COBRANCA_VALOR_MAXIMO, "Valor alto demais: confira.")
    .refine(temAteDuasCasas, "Use no máximo 2 casas decimais no valor."),
  divisao: z.array(z.object({
    employeeId: z.string().min(1),
    valor: z.number().positive("Cada pessoa precisa de um valor maior que zero.").refine(temAteDuasCasas, "Use no máximo 2 casas decimais."),
  })).min(1, "Escolha quem divide a cobrança.").max(50),
});

export type DadosCobranca = z.infer<typeof cobrancaSchema>;

/** Divide em partes iguais, em centavos; os centavos que sobram vão para os primeiros (93,34 + 93,33 + 93,33). */
export function dividirIgual(valorTotal: number, pessoas: number): number[] {
  if (pessoas <= 0) return [];
  const total = centavos(valorTotal);
  const base = Math.floor(total / pessoas);
  const sobra = total - base * pessoas;
  return Array.from({ length: pessoas }, (_, i) => (base + (i < sobra ? 1 : 0)) / 100);
}

/** Confere a divisão: pessoas sem repetir e a soma das partes igual ao total. Devolve o erro em texto ou null. */
export function erroDaDivisao(valorTotal: number, divisao: ReadonlyArray<{ employeeId: string; valor: number }>): string | null {
  if (new Set(divisao.map((d) => d.employeeId)).size !== divisao.length) return "A mesma pessoa aparece duas vezes na divisão.";
  const soma = divisao.reduce((s, d) => s + centavos(d.valor), 0);
  if (soma !== centavos(valorTotal)) {
    const br = (c: number) => (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `A divisão soma R$ ${br(soma)}, mas a cobrança é de R$ ${br(centavos(valorTotal))}.`;
  }
  return null;
}

/** Descrição gravada em cada parte: quando dividida, diz o total e entre quantas pessoas. */
export function descricaoDaParte(descricao: string, valorTotal: number, pessoas: number): string {
  if (pessoas <= 1) return descricao;
  const total = valorTotal.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${descricao} (rateio de R$ ${total} entre ${pessoas})`.slice(0, 200);
}
