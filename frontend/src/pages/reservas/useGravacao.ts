import { useRef, useState } from "react";

import { ApiError } from "../../api/client";
import { mensagemDe } from "./useCarga";

/** `desatualizada`: a tela está atrás do banco, e carregar a versão atual resolve. */
export type FalhaDeGravacao = { mensagem: string; desatualizada: boolean; existente?: { id: string; name: string } };

const CONFLITO = 409;

/** Uma gravação por vez: toque duplo não repete, e a recusa do servidor fica à vista. */
export function useGravacao() {
  const [gravando, setGravando] = useState(false);
  const [falha, setFalha] = useState<FalhaDeGravacao | null>(null);
  const ocupado = useRef(false);

  const gravar = async <T,>(acao: () => Promise<T>, aoGravar: (resultado: T) => void, aoConflitar?: () => void) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setGravando(true);
    setFalha(null);
    try {
      aoGravar(await acao());
    } catch (erro) {
      const conflito = erro instanceof ApiError && erro.status === CONFLITO;
      const existente = conflito ? (erro.body?.existing as FalhaDeGravacao["existente"]) : undefined;
      setFalha({ mensagem: mensagemDe(erro, "Não consegui salvar."), desatualizada: conflito && erro.body?.stale === true, existente });
      if (conflito) aoConflitar?.();
    } finally {
      ocupado.current = false;
      setGravando(false);
    }
  };

  return { gravando, falha, setFalha, gravar };
}
