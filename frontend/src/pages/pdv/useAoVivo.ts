import { useEffect, useRef } from "react";

import { ouvirMudancas } from "../../api/pdv";

/**
 * Relê a tela na hora em que alguém grava algo no PDV (aviso ao vivo do servidor). Com a aba escondida, só relê
 * quando ela volta. A função mais recente é a que roda: quem usa não precisa memorizá-la.
 */
export function useAoVivo(reler: () => void) {
  const atual = useRef(reler);
  atual.current = reler;
  useEffect(() => {
    let perdeu = false;
    const parar = ouvirMudancas(() => {
      if (document.visibilityState === "visible") atual.current();
      else perdeu = true;
    });
    const aoVoltar = () => {
      if (document.visibilityState !== "visible" || !perdeu) return;
      perdeu = false;
      atual.current();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => { parar(); document.removeEventListener("visibilitychange", aoVoltar); };
  }, []);
}
