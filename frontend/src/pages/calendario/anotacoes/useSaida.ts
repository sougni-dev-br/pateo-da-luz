import { useEffect, useState } from "react";

import type { Saida } from "../useRetidoAoVoltar";

/**
 * Fechar e voltar de um formulário: no meio da gravação não se fecha; com algo digitado, pergunta antes,
 * tanto no X quanto no "voltar" do navegador.
 */
export function useSaida({ sujo, ocupado, saida, aoFechar }: { sujo: boolean; ocupado: boolean; saida: Saida; aoFechar: () => void }) {
  // O que fez a pergunta aparecer: decide até onde o "Descartar" vai.
  const [pergunta, setPergunta] = useState<"fechar" | "voltar" | null>(null);
  const { voltou, continuar, concluirVolta, aoMudarAPerder } = saida;
  const aPerder = sujo || ocupado;

  useEffect(() => {
    aoMudarAPerder(aPerder);
    return () => aoMudarAPerder(false);
  }, [aPerder, aoMudarAPerder]);

  // O "voltar" tirou o formulário do endereço: a entrada é reposta na hora, senão um segundo "voltar"
  // sairia da tela com a pergunta ainda aberta. Gravando, não há o que perguntar.
  useEffect(() => {
    if (!voltou) return;
    if (!ocupado) setPergunta("voltar");
    continuar();
  }, [voltou]); // eslint-disable-line react-hooks/exhaustive-deps -- continuar muda a cada render

  return {
    perguntando: !ocupado && (pergunta !== null || voltou),
    fechar: () => { if (ocupado) return; if (sujo) setPergunta("fechar"); else aoFechar(); },
    continuarEditando: () => setPergunta(null),
    descartar: () => { aoFechar(); if (pergunta === "voltar") concluirVolta?.(); },
  };
}
