import { useState } from "react";

/** O que o "voltar" do navegador precisa para não levar embora um formulário com algo a perder. */
export type Saida = { voltou: boolean; continuar: () => void; concluirVolta?: () => void; aoMudarAPerder: (aPerder: boolean) => void };

/** Mantém na tela o que saiu do endereço enquanto houver algo digitado ou gravando. */
export function useRetidoAoVoltar<T extends string>(doEndereco: T | null) {
  const [ultimo, setUltimo] = useState(doEndereco);
  const [aPerder, setAPerder] = useState(false);
  if (doEndereco !== null && doEndereco !== ultimo) setUltimo(doEndereco);
  const voltou = doEndereco === null && aPerder && ultimo !== null;
  return { valor: doEndereco ?? (voltou ? ultimo : null), voltou, setAPerder };
}
