import { useEffect, useRef } from "react";

import { Alert, Button } from "../../../design-system";

/** Confirmação de descarte. Num formulário longo ela apareceria fora da vista: vem até a pessoa. */
export function Descarte({ aoDescartar, aoContinuar }: { aoDescartar: () => void; aoContinuar: () => void }) {
  const aviso = useRef<HTMLDivElement>(null);
  useEffect(() => {
    aviso.current?.scrollIntoView?.({ block: "nearest" });
    // O foco começa no que não apaga nada: um Enter distraído não perde o que foi digitado.
    aviso.current?.querySelector<HTMLButtonElement>("[data-continuar]")?.focus();
  }, []);
  return (
    <div ref={aviso}>
      <Alert tone="warning">
        Descartar o que foi digitado?{" "}
        <Button type="button" variant="secondary" size="sm" onClick={aoDescartar}>Descartar</Button>{" "}
        <Button type="button" size="sm" data-continuar onClick={aoContinuar}>Continuar editando</Button>
      </Alert>
    </div>
  );
}

/** Recarregar ou fechar a aba com algo digitado pede confirmação ao navegador. */
export function useAvisoAoSair(sujo: boolean) {
  useEffect(() => {
    if (!sujo) return undefined;
    const avisar = (evento: BeforeUnloadEvent) => { evento.preventDefault(); evento.returnValue = ""; };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [sujo]);
}
