import { useCallback, useEffect, useState } from "react";

import { mensagemDe } from "../anotacoes/formulario";

/** Lista de um cadastro, com recarga depois de gravar. `buscar` precisa ser estável. */
export function useLista<T>(buscar: () => Promise<T[]>) {
  const [itens, setItens] = useState<T[] | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    let vale = true;
    setFalha(null);
    buscar()
      .then((r) => { if (vale) setItens(r); })
      .catch((x) => { if (vale) setFalha(mensagemDe(x, "Não foi possível carregar.")); });
    return () => { vale = false; };
  }, [buscar, versao]);
  return { itens, falha, recarregar: useCallback(() => setVersao((v) => v + 1), []) };
}
