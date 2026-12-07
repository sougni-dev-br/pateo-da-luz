import { useCallback, useEffect, useState } from "react";

export const mensagemDe = (erro: unknown, padrao: string) => (erro instanceof Error ? erro.message : padrao);

type Resultado<T> = { de: unknown; versao: number; dados: T | null; erro: string | null; lidoEm: Date | null };

/**
 * Carrega o que `carregar` devolve (memorize com useCallback). Resposta atrasada é descartada, e o que
 * foi lido para outro pedido (outro dia, outro filtro) não aparece enquanto o novo não chega. Se a
 * releitura do mesmo pedido falhar, o que já estava na tela continua, junto com o erro.
 */
export function useCarga<T>(carregar: (signal: AbortSignal) => Promise<T>) {
  const [resultado, setResultado] = useState<Resultado<T>>({ de: null, versao: 0, dados: null, erro: null, lidoEm: null });
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    const controle = new AbortController();
    setResultado((atual) => ({ ...atual, erro: null }));
    carregar(controle.signal).then(
      (dados) => {
        if (!controle.signal.aborted) setResultado({ de: carregar, versao, dados, erro: null, lidoEm: new Date() });
      },
      (falha) => {
        if (controle.signal.aborted) return;
        const erro = mensagemDe(falha, "Não consegui carregar.");
        setResultado((anterior) => {
          const mesmo = anterior.de === carregar;
          return { de: carregar, versao, erro, dados: mesmo ? anterior.dados : null, lidoEm: mesmo ? anterior.lidoEm : null };
        });
      },
    );
    return () => controle.abort();
  }, [carregar, versao]);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  /** Para quando a gravação já devolveu o registro novo: evita reler e piscar a tela. */
  const substituir = useCallback((dados: T) => setResultado((r) => ({ ...r, dados, erro: null, lidoEm: new Date() })), []);
  const atual = resultado.de === carregar;
  return {
    dados: atual ? resultado.dados : null,
    erro: atual ? resultado.erro : null,
    lidoEm: atual ? resultado.lidoEm : null,
    carregando: !atual || resultado.versao !== versao,
    recarregar,
    substituir,
  };
}
