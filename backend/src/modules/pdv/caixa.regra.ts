// Regras da loja para fechar, conferir e sangrar o caixa. Só a decisão, sem banco: quem chama lê a configuração
// e confere as permissões.

export type FechamentoDoTurno = "SEPARADO" | "ABRIU_FECHA" | "ABRIU_FECHA_E_CONFERE";
export type SenhaNaSangria = "NUNCA" | "ACIMA_DO_VALOR" | "SEMPRE";

type CaixaEntregue = { modo: "FIXO" | "POR_PESSOA"; responsavelId: string; entreguePorId: string | null };

export const QUEM_ENTREGOU_NAO_CONFERE = "Quem entregou o caixa não pode conferi-lo. Chame outra pessoa.";
export const RESPONSAVEL_NAO_CONFERE = "Quem responde pelo caixa não confere o próprio caixa. Chame outra pessoa.";

/** A loja deixa quem abriu o caixa (o responsável por ele) conferir o próprio. */
export const confereOProprio = (regra: FechamentoDoTurno, caixa: { responsavelId: string }, pessoaId: string) =>
  regra === "ABRIU_FECHA_E_CONFERE" && caixa.responsavelId === pessoaId;

/** Por que esta pessoa não confere este caixa, ou null se pode (a permissão é conferida à parte). */
export function recusaDaConferencia(regra: FechamentoDoTurno, caixa: CaixaEntregue, pessoaId: string): string | null {
  if (confereOProprio(regra, caixa, pessoaId)) return null;
  if (caixa.entreguePorId === pessoaId) return QUEM_ENTREGOU_NAO_CONFERE;
  if (caixa.modo === "POR_PESSOA" && caixa.responsavelId === pessoaId) return RESPONSAVEL_NAO_CONFERE;
  return null;
}

export function sangriaPedeSenha(regra: { senhaNaSangria: SenhaNaSangria; sangriaSemSenhaAte: { toString(): string } }, valor: { toString(): string }) {
  if (regra.senhaNaSangria !== "ACIMA_DO_VALOR") return regra.senhaNaSangria === "SEMPRE";
  return Math.round(Number(valor.toString()) * 100) > Math.round(Number(regra.sangriaSemSenhaAte.toString()) * 100);
}
