import { useState } from "react";

import { TextField } from "../../../design-system";

type Props = { label: string; valor: number; min: number; max: number; hint?: string; aoMudar: (valor: number) => void };

/** Guarda o que está escrito: converter a cada tecla apagaria o "-" antes do número. */
export function CampoNumero({ valor, aoMudar, ...campo }: Props) {
  const [texto, setTexto] = useState(String(valor));
  return <TextField {...campo} type="number" value={texto} onChange={(e) => { setTexto(e.target.value); aoMudar(Number(e.target.value)); }} />;
}
