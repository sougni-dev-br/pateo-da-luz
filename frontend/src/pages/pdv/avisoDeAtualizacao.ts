// O que as telas dizem sobre a atualização do programa da loja. Só leitura: aplicar é de outra etapa.
import { useEffect, useState } from "react";

import { atualizacaoDoPdv, type AvisoDeAtualizacao } from "../../api/pdv";

/** Nos últimos dias do prazo o aviso fica mais forte (plano §4.5). */
export const DIAS_DO_AVISO_FORTE = 7;
const DIA_MS = 24 * 60 * 60 * 1000;

export type SituacaoDoPrazo = "sem-prazo" | "no-prazo" | "ultimos-dias" | "vencido";

/** `limite` e `hoje` são datas AAAA-MM-DD (a data operacional da loja, não a do servidor de versões). */
export function situacaoDoPrazo(limite: string | null | undefined, hoje: string): { situacao: SituacaoDoPrazo; diasRestantes: number | null } {
  if (!limite) return { situacao: "sem-prazo", diasRestantes: null };
  const diasRestantes = Math.round((Date.parse(`${limite}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / DIA_MS);
  if (diasRestantes < 0) return { situacao: "vencido", diasRestantes };
  return { situacao: diasRestantes <= DIAS_DO_AVISO_FORTE ? "ultimos-dias" : "no-prazo", diasRestantes };
}

const hojeLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const dataDeHoje = hojeLocal;

export const dataEmPortugues = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

const CONSULTAR_A_CADA_MS = 10 * 60_000;

/** `null` enquanto não se sabe, ou se o servidor não respondeu: a tela fica sem aviso, sem inventar nada. */
export function useAvisoDeAtualizacao(): AvisoDeAtualizacao | null {
  const [aviso, setAviso] = useState<AvisoDeAtualizacao | null>(null);
  useEffect(() => {
    let vivo = true;
    const consultar = async () => {
      try {
        const novo = await atualizacaoDoPdv.aviso();
        if (vivo) setAviso(novo);
      } catch {
        // Informação de apoio: a venda não depende dela.
        if (vivo) setAviso(null);
      }
    };
    void consultar();
    const relogio = setInterval(() => void consultar(), CONSULTAR_A_CADA_MS);
    return () => { vivo = false; clearInterval(relogio); };
  }, []);
  return aviso;
}
