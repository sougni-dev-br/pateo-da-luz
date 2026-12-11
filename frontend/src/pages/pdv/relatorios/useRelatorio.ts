// Leitura de um relatório: relê quando o filtro muda e quando o servidor avisa de movimento.
import { useCallback, useEffect, useRef, useState } from "react";

import { useAoVivo } from "../useAoVivo";
import { mensagemDe } from "../useAcao";

/** Com o salão cheio há gravação a toda hora: o relatório relê no máximo uma vez neste intervalo. */
export const INTERVALO_MINIMO_MS = 15_000;

/** `ler` precisa ser estável (função do módulo) e `filtro`, um objeto de estado. */
export function useRelatorio<F, T>(ler: (filtro: F) => Promise<T>, filtro: F, parado?: (dados: T) => boolean) {
  const [dados, setDados] = useState<T | null>(null);
  const [lidoAs, setLidoAs] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const pedido = useRef(0);
  const ultima = useRef(0);
  const espera = useRef<number>();

  const carregar = useCallback(async () => {
    const este = ++pedido.current;
    ultima.current = Date.now();
    try {
      const lido = await ler(filtro);
      if (este !== pedido.current) return; // o filtro mudou enquanto este vinha
      setDados(lido);
      setLidoAs(new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }));
      setErro(null);
    } catch (falha) {
      if (este === pedido.current) setErro(mensagemDe(falha));
    }
  }, [ler, filtro]);

  // Só recomeça do zero quando o recorte muda: "Mostrar mais" e os filtros da lista mantêm o que está na tela.
  const { de, ate, turno, tipo } = filtro as { de?: string; ate?: string; turno?: number; tipo?: string };
  const recorte = JSON.stringify([de, ate, turno, tipo]);
  const anterior = useRef(recorte);
  useEffect(() => {
    if (anterior.current !== recorte) setDados(null);
    anterior.current = recorte;
    setErro(null);
    void carregar();
    return () => window.clearTimeout(espera.current);
  }, [carregar, recorte]);

  useAoVivo(() => {
    if (dados && parado?.(dados)) return; // período que já passou: o movimento de agora não o muda
    window.clearTimeout(espera.current);
    espera.current = window.setTimeout(() => void carregar(), Math.max(0, ultima.current + INTERVALO_MINIMO_MS - Date.now()));
  });

  return { dados, lidoAs, erro, carregar };
}
