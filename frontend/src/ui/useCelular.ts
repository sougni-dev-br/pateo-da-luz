import { useSyncExternalStore } from "react";

const CONSULTA = "(max-width: 767px)";

function assinar(avisar: () => void) {
  const consulta = window.matchMedia?.(CONSULTA);
  consulta?.addEventListener("change", avisar);
  return () => consulta?.removeEventListener("change", avisar);
}

/** Celular (até 767 px) segue as pranchas de 375; dali em diante, as de 1280. */
export const useCelular = () => useSyncExternalStore(assinar, () => window.matchMedia?.(CONSULTA).matches ?? false);
