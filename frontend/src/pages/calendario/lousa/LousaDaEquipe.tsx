import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { getCalendarBoard } from "../../../api/client";
import { useSession } from "../../../context/SessionContext";
import { hasPermission } from "../../../lib/permissions";
import { Lousa } from "./Lousa";

/** Cala o que a lousa cobre (menu, topo): senão o teclado e o leitor de tela seguem navegando por trás. */
function useSistemaCalado() {
  const ref = useRef<HTMLDivElement>(null);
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
    aqui.focus({ preventScroll: true });
    return () => calados.forEach((el) => el.removeAttribute("inert"));
  }, []);
  return ref;
}

/** A lousa para quem está logado: mostra o mesmo que a TV vê. */
export function LousaDaEquipe() {
  const navegar = useNavigate();
  const { key } = useLocation();
  const { user } = useSession();
  const ref = useSistemaCalado();
  const sair = () => {
    // Volta para onde estava (com o mês que olhava); aberta direto pelo endereço, vai ao que a pessoa pode ver.
    if (key !== "default") navegar(-1);
    else navegar(hasPermission(user, "calendar", "view") ? "/calendario" : "/");
  };
  return (
    <div ref={ref} tabIndex={-1}>
      <Lousa buscar={getCalendarBoard} aoSair={sair} />
    </div>
  );
}
