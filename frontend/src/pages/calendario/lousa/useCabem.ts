import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Espaço guardado para o "+N" embaixo da célula, em múltiplos da letra dela. */
const ALTURA_DO_MAIS = 1.5;
const LETRA_PADRAO_PX = 16;
const px = (valor: string) => Number.parseFloat(valor) || 0;

/** Muda sempre que a janela ou o próprio quadro mudam de tamanho (um aviso no topo encolhe o quadro). */
export function useTamanho(ref: RefObject<HTMLElement | null>) {
  const [tamanho, setTamanho] = useState("");
  useEffect(() => {
    const medir = () => setTamanho(`${window.innerWidth}x${window.innerHeight}:${ref.current?.clientWidth}x${ref.current?.clientHeight}:${Date.now()}`);
    window.addEventListener("resize", medir);
    const observador = typeof ResizeObserver === "function" && ref.current ? new ResizeObserver(() => setTamanho(`${ref.current?.clientWidth}x${ref.current?.clientHeight}`)) : null;
    if (ref.current) observador?.observe(ref.current);
    return () => {
      window.removeEventListener("resize", medir);
      observador?.disconnect();
    };
  }, [ref]);
  return tamanho;
}

/**
 * Quantas linhas (`data-linha`) cabem na célula sem cortar nenhuma pela metade. A cada conteúdo ou
 * tamanho novo desenha todas, mede antes de pintar e fica só com as que cabem.
 */
export function useCabem(total: number, conteudo: string) {
  const ref = useRef<HTMLElement>(null);
  const [medida, setMedida] = useState<{ de: string; cabem: number } | null>(null);
  const cabem = medida?.de === conteudo ? medida.cabem : total;
  useLayoutEffect(() => {
    const celula = ref.current;
    if (!celula || medida?.de === conteudo) return;
    // Sem altura definida (telas em pé) a célula cresce com o conteúdo: tudo cabe.
    if (!celula.clientHeight || celula.scrollHeight <= celula.clientHeight + 1) {
      setMedida({ de: conteudo, cabem: total });
      return;
    }
    const estilo = window.getComputedStyle(celula);
    const limite = celula.getBoundingClientRect().bottom - px(estilo.paddingBottom) - (px(estilo.fontSize) || LETRA_PADRAO_PX) * ALTURA_DO_MAIS;
    const linhas = Array.from(celula.querySelectorAll("[data-linha]"));
    const primeiraFora = linhas.findIndex((linha) => linha.getBoundingClientRect().bottom > limite);
    setMedida({ de: conteudo, cabem: primeiraFora === -1 ? total : primeiraFora });
  }, [conteudo, total, medida]);
  return { ref, cabem };
}
