// Gorjeta repassada que está DENTRO dos itens da folha.
//
// O DRE tira o serviço (gorjeta) da receita: netAmount = bruto − serviço − comissão. Mas o
// salário/rescisão lançado na folha já traz a gorjeta que a equipe recebeu. Sem abater, a
// mesma gorjeta pesava duas vezes no resultado: uma vez fora da receita e outra em Pessoal.
// Aqui sai de Pessoal só o que foi de fato repassado e está dentro do item; a sobra que não foi
// paga (fundo, livre, redistribuir) não está em nenhum item e continua fora dos dois lados.

export type ItemFolhaComGorjeta = {
  type: string;
  amount: number;
  details: unknown;
};

export type LinhaDespesaFolha = {
  dreCategory: string | null;
  total: string;
  [chave: string]: unknown;
};

// Só salário e rescisão: adiantamento e VT não levam gorjeta, e a média de gorjeta de
// férias/13º é outra conta (paga pela casa, não repasse do serviço do mês).
const TIPOS_COM_GORJETA = new Set(["SALARIO", "RESCISAO"]);

const arredonda2 = (n: number) => Math.round(n * 100) / 100;

function numeroDe(valor: unknown): number {
  const n = typeof valor === "number" ? valor : typeof valor === "string" ? Number(valor) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Formatos gravados em PayrollItem.details:
//  - extrato do RH: `gorjeta` (a gorjeta líquida da rubrica, que está dentro do líquido);
//  - salário combinado: `gorjetaIntegral` (a gorjeta inteira somada ao combinado; já contém a do
//    extrato, então prevalece sobre ela e nunca se soma);
//  - lista de pagamento sem registro: `gorjeta` (a que entrou no total a pagar).
export function gorjetaNoItemDaFolha(item: ItemFolhaComGorjeta): number {
  if (!TIPOS_COM_GORJETA.has(item.type)) return 0;
  const d = item.details;
  if (d == null || typeof d !== "object" || Array.isArray(d)) return 0;
  const detalhes = d as Record<string, unknown>;
  const gorjeta = numeroDe(detalhes.gorjetaIntegral) || numeroDe(detalhes.gorjeta);
  return arredonda2(Math.min(gorjeta, Math.max(0, item.amount)));
}

// Abate de cada categoria a gorjeta contida nos seus itens. Não muta as linhas recebidas.
export function descontarGorjetaDaFolha<L extends LinhaDespesaFolha>(
  linhas: L[],
  itens: Array<ItemFolhaComGorjeta & { dreCategoryId: string | null }>,
): { linhas: L[]; gorjetaAbatida: number } {
  const porCategoria = new Map<string | null, number>();
  for (const item of itens) {
    const gorjeta = gorjetaNoItemDaFolha(item);
    if (gorjeta > 0) porCategoria.set(item.dreCategoryId, (porCategoria.get(item.dreCategoryId) ?? 0) + gorjeta);
  }
  let gorjetaAbatida = 0;
  const ajustadas = linhas.map((linha) => {
    const gorjeta = porCategoria.get(linha.dreCategory) ?? 0;
    if (gorjeta === 0) return linha;
    const abatida = Math.min(gorjeta, Math.max(0, Number(linha.total)));
    gorjetaAbatida += abatida;
    return { ...linha, total: String(arredonda2(Number(linha.total) - abatida)) };
  });
  return { linhas: ajustadas, gorjetaAbatida: arredonda2(gorjetaAbatida) };
}

// Soma da gorjeta contida num conjunto de itens (para quem só precisa do total, sem categoria).
export function totalGorjetaNosItens(itens: ItemFolhaComGorjeta[]): number {
  return arredonda2(itens.reduce((soma, item) => soma + gorjetaNoItemDaFolha(item), 0));
}
