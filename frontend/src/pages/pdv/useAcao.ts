import { useCallback, useState } from "react";

import { ApiError } from "../../api/client";

export const mensagemDe = (erro: unknown) => (erro instanceof ApiError || erro instanceof Error ? erro.message : "Não foi possível concluir. Tente de novo.");

/** Roda uma chamada do PDV uma de cada vez: o botão fica ocupado e o erro aparece na tela, nunca some em silêncio. */
export function useAcao() {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const rodar = useCallback(async <T,>(acao: () => Promise<T>): Promise<T | null> => {
    setOcupado(true);
    setErro(null);
    try {
      return await acao();
    } catch (e) {
      setErro(mensagemDe(e));
      return null;
    } finally {
      setOcupado(false);
    }
  }, []);

  return { ocupado, erro, setErro, rodar };
}

/** Para ações com PIN: devolve a mensagem de erro em vez de guardar, para o diálogo do PIN mostrar. */
export async function tentar(acao: () => Promise<unknown>, depois?: () => void): Promise<string | null> {
  try {
    await acao();
    depois?.();
    return null;
  } catch (e) {
    return mensagemDe(e);
  }
}
