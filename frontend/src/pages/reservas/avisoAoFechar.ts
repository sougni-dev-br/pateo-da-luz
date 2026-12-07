import { useEffect } from "react";

/** Avisa antes de fechar ou recarregar a página com algo preenchido e não salvo. */
export function useAvisoAoFechar(ativo: boolean) {
  useEffect(() => {
    if (!ativo) return;
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [ativo]);
}
