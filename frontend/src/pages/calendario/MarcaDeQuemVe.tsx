import { Globe, Lock, Users } from "lucide-react";

import type { CalendarVisibility } from "../../api/client";
import { NOME_DE_QUEM_VE } from "./anotacoes/quemVeRegras";

const ICONES = { PUBLICA: Globe, GRUPO: Users, PRIVADA: Lock };

/** Distingue os três tipos de anotação. `soIcone` é para onde não cabe texto (grade do mês). */
export function MarcaDeQuemVe({ tipo, soIcone = false }: { tipo: CalendarVisibility; soIcone?: boolean }) {
  const Icone = ICONES[tipo];
  return (
    <span className="cal-quem-ve" data-quem-ve={tipo} title={soIcone ? NOME_DE_QUEM_VE[tipo] : undefined}>
      <Icone size={12} aria-hidden />{!soIcone && ` ${NOME_DE_QUEM_VE[tipo]}`}
    </span>
  );
}
