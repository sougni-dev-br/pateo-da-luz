import { useEffect, useState } from "react";

import { TextField } from "../../design-system";
import { diaValido } from "./formato";

/**
 * Data de filtro. O navegador emite anos incompletos (0002) enquanto se digita: ficam no campo, sem ir
 * para a consulta; ao sair, o campo volta a mostrar a data em uso.
 */
export function CampoDeDia({ rotulo, valor, onMudar }: { rotulo: string; valor: string; onMudar: (dia: string) => void }) {
  const [texto, setTexto] = useState(valor);
  useEffect(() => setTexto(valor), [valor]);
  const mudar = (dia: string) => {
    setTexto(dia);
    if (dia === "" || diaValido(dia)) onMudar(dia);
  };
  return <TextField label={rotulo} type="date" value={texto} onChange={(e) => mudar(e.target.value)} onBlur={() => setTexto(valor)} />;
}
