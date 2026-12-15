// Quem abre o turno e quem o confirma. A loja escolhe a regra (`quemAbreOTurno`); aqui só a decisão, sem banco.
// Permissão sempre por chave e ação, nunca por cargo: `podeAbrir` é "pdv-turno" criar e `eGestor` é "pdv-cadastros"
// administrar, conferidas por quem chama.

export type QuemAbreOTurno = "GESTOR" | "ATENDENTE" | "ATENDENTE_CONFIRMA";

export type DecisaoDeAbertura =
  | { ok: true; regra: QuemAbreOTurno; precisaConfirmar: boolean }
  | { ok: false; status: 403; motivo: string };

export const SO_O_GESTOR_ABRE = "Nesta loja só o gestor abre o turno. Chame o gestor.";
const SEM_PERMISSAO_PARA_ABRIR = "Esta pessoa não tem permissão para abrir o turno.";

/** Abertura pelo atendimento (sem a senha do gestor): vale conforme a regra da loja. */
export function decidirAbertura(regraDaLoja: QuemAbreOTurno, quem: { podeAbrir: boolean; eGestor: boolean }): DecisaoDeAbertura {
  if (!quem.podeAbrir) return { ok: false, status: 403, motivo: SEM_PERMISSAO_PARA_ABRIR };
  // Gestor abrindo é o caminho de sempre: a abertura já é a dele e não há o que confirmar.
  if (quem.eGestor) return { ok: true, regra: "GESTOR", precisaConfirmar: false };
  if (regraDaLoja === "GESTOR") return { ok: false, status: 403, motivo: SO_O_GESTOR_ABRE };
  return { ok: true, regra: regraDaLoja, precisaConfirmar: regraDaLoja === "ATENDENTE_CONFIRMA" };
}

export type DecisaoDeConfirmacao = { ok: true } | { ok: false; status: 403 | 409; motivo: string };

export function decidirConfirmacao(
  turno: { regra: QuemAbreOTurno; confirmadoEm: Date | null; abertoPorId: string; status: "ABERTO" | "EM_CONFERENCIA" | "FECHADO" },
  quem: { id: string; podeConferir: boolean },
): DecisaoDeConfirmacao {
  if (turno.regra !== "ATENDENTE_CONFIRMA" || turno.confirmadoEm) return { ok: false, status: 409, motivo: "Este turno não tem confirmação pendente." };
  if (turno.status === "FECHADO") return { ok: false, status: 409, motivo: "O turno já foi fechado." };
  if (!quem.podeConferir) return { ok: false, status: 403, motivo: "Esta pessoa não pode confirmar: precisa conferir caixa no PDV." };
  if (quem.id === turno.abertoPorId) return { ok: false, status: 403, motivo: "Quem abriu o turno não o confirma: chame outra pessoa que confere caixa." };
  return { ok: true };
}
