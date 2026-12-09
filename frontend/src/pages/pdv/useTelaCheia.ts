import { useEffect, useRef } from "react";

/**
 * A venda cobre a tela inteira (sem o menu e o topo do ERP). O que fica por trás é calado (inert): o teclado e o leitor
 * de tela não seguem navegando no ERP escondido. Mesmo jeito da Lousa do Calendário.
 */
export function useTelaCheia<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const aqui = ref.current;
    const sistema = aqui?.closest(".app-shell");
    if (!aqui || !sistema) return undefined;
    const calados: Element[] = [];
    for (let no: Element = aqui; no !== sistema && no.parentElement; no = no.parentElement) {
      for (const irmao of Array.from(no.parentElement.children)) {
        if (irmao === no || irmao.hasAttribute("inert")) continue;
        irmao.setAttribute("inert", "");
        calados.push(irmao);
      }
    }
    return () => calados.forEach((el) => el.removeAttribute("inert"));
  }, []);
  return ref;
}
