// Impressão de folha em bobina de 80 mm: portal fora da tela e classe no body só enquanto imprime.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const CLASSE_IMPRIMINDO = "imprimindo-pre-conta";

export function useFolhaImpressa<T>(folha: (dados: T) => ReactNode): { imprimir: (dados: T) => void; portal: ReactNode } {
  const [dados, setDados] = useState<{ valor: T } | null>(null);

  useEffect(() => {
    if (!dados) return;
    document.body.classList.add(CLASSE_IMPRIMINDO);
    const encerrar = () => {
      document.body.classList.remove(CLASSE_IMPRIMINDO);
      window.removeEventListener("afterprint", encerrar);
      setDados(null);
    };
    window.addEventListener("afterprint", encerrar);
    const modoImpressao = window.matchMedia?.("print");
    const aoMudarModo = (e: MediaQueryListEvent) => { if (!e.matches) encerrar(); };
    modoImpressao?.addEventListener?.("change", aoMudarModo);
    const quadro = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(quadro);
      window.removeEventListener("afterprint", encerrar);
      modoImpressao?.removeEventListener?.("change", aoMudarModo);
      document.body.classList.remove(CLASSE_IMPRIMINDO);
    };
  }, [dados]);

  const imprimir = useCallback((valor: T) => setDados({ valor }), []);
  const portal = dados ? createPortal(<div className="pc-raiz">{folha(dados.valor)}</div>, document.body) : null;
  return { imprimir, portal };
}
