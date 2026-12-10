import { useCallback, useState } from "react";

import { ApiError } from "../../api/client";

// O navegador relata a rede caída em inglês, com um texto diferente em cada um.
const SEM_REDE = /failed to fetch|load failed|networkerror/i;

export const mensagemDe = (erro: unknown) => {
  if (erro instanceof TypeError && SEM_REDE.test(erro.message)) return "Sem conexão com o servidor do PDV. Confira a rede e tente de novo.";
  return erro instanceof ApiError || erro instanceof Error ? erro.message : "Não foi possível concluir. Tente de novo.";
};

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
