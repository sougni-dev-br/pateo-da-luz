// Vínculos do funcionário: a pessoa é uma só (CPF), cada passagem pela empresa é um vínculo
// com número de registro interno. O vínculo ATUAL espelha o cadastro (Employee); os
// ANTERIORES guardam os próprios dados — é onde entra a rescisão de quem saiu e voltou.
import { round2 } from "./vt-calc.js";

const VALOR_MAXIMO = 1_000_000;
const TEXTO_MAXIMO = 300;

const isoDia = (x: Date) => x.toISOString().slice(0, 10);
const br = (x: Date) => isoDia(x).split("-").reverse().join("/");

/** aaaa-mm-dd de verdade (13/40 não passa), em meia-noite UTC. */
function dia(v: unknown): Date | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const x = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(x.getTime()) && isoDia(x) === v ? x : null;
}
const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, TEXTO_MAXIMO) : null);

export type DadosVinculoAnterior = { companyId: string; matricula: string | null; admissao: Date; saida: Date; motivo: string | null };
type Resultado<T> = { ok: true; dados: T } | { ok: false; erro: string };

export function validarVinculoAnterior(
  b: Record<string, unknown>,
  ctx: { hojeIso: string; admissaoCarteiraAtual: Date | null; anteriores: Array<{ admissao: Date | null; saida: Date | null }> },
): Resultado<DadosVinculoAnterior> {
  const erro = (e: string) => ({ ok: false as const, erro: e });
  const companyId = texto(b.companyId);
  if (!companyId) return erro("Informe a empresa do vínculo.");
  const admissao = dia(b.admissao);
  if (!admissao) return erro("Informe a data de admissão do vínculo.");
  const saida = dia(b.saida);
  if (!saida) return erro("Informe a data de saída do vínculo.");
  if (saida < admissao) return erro("A saída não pode ser antes da admissão.");
  if (isoDia(saida) > ctx.hojeIso) return erro("A saída de um vínculo anterior não pode ser futura.");
  // Admissão em carteira do cadastro = começo do registro atual; o anterior tem de acabar antes.
  if (ctx.admissaoCarteiraAtual && saida >= ctx.admissaoCarteiraAtual) {
    return erro(`A saída precisa ser antes do registro atual, que começa em ${br(ctx.admissaoCarteiraAtual)}.`);
  }
  const cruza = ctx.anteriores.some((v) => v.admissao && v.saida && admissao <= v.saida && saida >= v.admissao);
  if (cruza) return erro("O período cruza outro vínculo anterior desta pessoa.");
  return { ok: true, dados: { companyId, matricula: texto(b.matricula), admissao, saida, motivo: texto(b.motivo) } };
}

export type DadosRescisaoVinculo = { bruto: number; desconto: number; rotuloDesconto: string | null; liquido: number; gorjeta: number; vencimento: Date; notas: string | null };

/** Rescisão de um vínculo anterior: valores do termo da contabilidade, título único. */
export function validarRescisaoVinculo(b: Record<string, unknown>): Resultado<DadosRescisaoVinculo> {
  const erro = (e: string) => ({ ok: false as const, erro: e });
  const bruto = Number(b.grossAmount);
  if (!Number.isFinite(bruto) || bruto <= 0 || bruto > VALOR_MAXIMO) return erro("Informe o bruto do termo de rescisão.");
  const desconto = b.otherDiscount == null || b.otherDiscount === "" ? 0 : Number(b.otherDiscount);
  if (!Number.isFinite(desconto) || desconto < 0 || desconto > VALOR_MAXIMO) return erro("Desconto inválido.");
  const liquido = round2(bruto - desconto);
  if (liquido <= 0) return erro("O líquido precisa ser maior que zero.");
  // Gorjeta que veio dentro do bruto: o DRE precisa dela para não contar duas vezes.
  const gorjeta = b.gorjeta == null || b.gorjeta === "" ? 0 : Number(b.gorjeta);
  if (!Number.isFinite(gorjeta) || gorjeta < 0 || gorjeta > bruto) return erro("A gorjeta precisa estar entre zero e o bruto.");
  const vencimento = dia(b.dueDate);
  if (!vencimento || vencimento.getUTCFullYear() < 2000 || vencimento.getUTCFullYear() > 2100) return erro("Informe o vencimento.");
  return { ok: true, dados: { bruto: round2(bruto), desconto: round2(desconto), rotuloDesconto: texto(b.otherDiscountLabel), liquido, gorjeta: round2(gorjeta), vencimento, notas: texto(b.notes) } };
}

/** Competências (ano*12+mês) cujas rescisões sem vínculo pertencem a este período. */
export function competenciasDoVinculo(admissao: Date, saida: Date, saidaAtual: Date | null) {
  const mes = (x: Date) => x.getUTCFullYear() * 12 + x.getUTCMonth() + 1;
  // O mês do desligamento ainda aberto no cadastro é do vínculo atual.
  const doAtual = saidaAtual ? mes(saidaAtual) : null;
  return (ano: number, m: number) => {
    const c = ano * 12 + m;
    return c >= mes(admissao) && c <= mes(saida) && c !== doAtual;
  };
}

export type CadastroDoVinculoAtual = {
  companyId: string | null; admissionDate: Date | null; admissaoCarteira: Date | null;
  terminationDate: Date | null; terminationReason: string | null;
};
export type LinhaVinculo = {
  id: string; numero: number; atual: boolean; companyId: string | null; matricula: string | null;
  admissao: Date | null; saida: Date | null; motivo: string | null;
};
export type ItemRescisao = { id: string; vinculoId: string | null; amount: unknown; dueDate: Date; paymentDate: Date | null; details?: unknown };

/** Lançada pela tela de vínculos. Sem isso, num vínculo anterior, foi MOVIDA do cadastro para ele. */
export function lancadaPeloVinculo(details: unknown): boolean {
  return typeof (details as { vinculoNumero?: unknown } | null | undefined)?.vinculoNumero === "number";
}

/** Atual primeiro, depois os anteriores do mais recente para o mais antigo. */
export function montarListaVinculos(
  emp: CadastroDoVinculoAtual, linhas: LinhaVinculo[], empresas: Map<string, string>, itens: ItemRescisao[],
) {
  const montada = linhas.map((l) => {
    const dados = l.atual
      ? { companyId: emp.companyId, admissao: emp.admissaoCarteira ?? emp.admissionDate, saida: emp.terminationDate, motivo: emp.terminationReason }
      : { companyId: l.companyId, admissao: l.admissao, saida: l.saida, motivo: l.motivo };
    // Rescisão sem vínculo é a lançada pela tela de Rescisões: pertence ao atual.
    const meus = itens.filter((i) => (l.atual ? i.vinculoId == null : i.vinculoId === l.id));
    const rescisao = meus.length === 0 ? null : {
      itemId: meus[0].id,
      valor: round2(meus.reduce((a, i) => a + Number(i.amount), 0)),
      vencimento: isoDia(meus[0].dueDate),
      paga: meus.every((i) => i.paymentDate != null),
      movida: !l.atual && meus.every((i) => !lancadaPeloVinculo(i.details)),
    };
    return {
      id: l.id, numero: l.numero, atual: l.atual, matricula: l.matricula,
      companyId: dados.companyId, empresa: dados.companyId ? empresas.get(dados.companyId) ?? null : null,
      admissao: dados.admissao ? isoDia(dados.admissao) : null,
      saida: dados.saida ? isoDia(dados.saida) : null,
      motivo: dados.motivo, rescisao,
    };
  });
  return montada.sort((a, b) => Number(b.atual) - Number(a.atual) || String(b.saida).localeCompare(String(a.saida)));
}
