import { useCallback, useEffect, useState } from "react";

import { getCalendar, type CalendarView } from "../../api/client";

type Carga = { chave: string; visao: CalendarView; em: Date };

export function usePeriodo(inicio: string, fim: string) {
  const [carga, setCarga] = useState<Carga | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [versao, setVersao] = useState(0);
  const chave = `${inicio}:${fim}`;

  useEffect(() => {
    // Trocar de período depressa cancela o pedido anterior: só a resposta do período atual vale.
    const pedido = new AbortController();
    setCarregando(true);
    setErro(null);
    getCalendar(inicio, fim, pedido.signal)
      .then((visao) => { if (!pedido.signal.aborted) { setCarga({ chave: `${inicio}:${fim}`, visao, em: new Date() }); setCarregando(false); } })
      .catch((falha) => {
        if (pedido.signal.aborted) return;
        setErro(falha instanceof Error ? falha.message : "Não foi possível carregar o calendário.");
        setCarregando(false);
      });
    return () => pedido.abort();
  }, [inicio, fim, versao]);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  // Nunca mostrar os dados de um período sob o título de outro.
  return { carga: carga?.chave === chave ? carga : null, erro, carregando, recarregar };
}
