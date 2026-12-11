// Chips e aviso de internet, SEFAZ e fila de notas (tela 7 do Shine PDV). Informam; nunca travam a venda.
import { useEffect, useState } from "react";

import { aparelhoPdv, type SituacaoDaLojaNoServidor } from "../../api/pdv";
import { Aviso, ChipStatus } from "../../ui";
import { conferirVersaoDoPdv } from "./versaoDoPdv";

const CONSULTAR_A_CADA_MS = 30_000;

/** `null` enquanto não se sabe (ou se o servidor não respondeu): a tela fica sem chips, sem inventar "ok". */
export function useSituacaoDaLoja(): SituacaoDaLojaNoServidor | null {
  const [situacao, setSituacao] = useState<SituacaoDaLojaNoServidor | null>(null);
  useEffect(() => {
    let vivo = true;
    const consultar = async () => {
      try {
        const nova = await aparelhoPdv.situacao();
        conferirVersaoDoPdv(nova.versao);
        if (vivo) setSituacao(nova);
      } catch {
        // Informação de apoio: as chamadas da venda é que avisam quando o servidor não responde.
        if (vivo) setSituacao(null);
      }
    };
    void consultar();
    const relogio = setInterval(() => void consultar(), CONSULTAR_A_CADA_MS);
    return () => { vivo = false; clearInterval(relogio); };
  }, []);
  return situacao;
}

export function ChipsDaLoja({ situacao, soProblemas = false }: { situacao: SituacaoDaLojaNoServidor | null; soProblemas?: boolean }) {
  if (!situacao) return null;
  const { internet, emiteNota, notasNaFila } = situacao;
  if (soProblemas && internet && notasNaFila === 0) return null;
  return (
    <>
      <ChipStatus situacao={internet ? "internet-ok" : "sem-internet"} />
      {notasNaFila > 0
        ? <ChipStatus situacao="contingencia" naFila={notasNaFila} />
        : internet && emiteNota && <ChipStatus situacao="sefaz-ok" />}
    </>
  );
}

const notas = (n: number) => `${n} ${n === 1 ? "nota" : "notas"}`;

export function AvisoDaLoja({ situacao }: { situacao: SituacaoDaLojaNoServidor | null }) {
  if (!situacao) return null;
  const { internet, emiteNota, notasNaFila, notasRecusadas } = situacao;
  return (
    <>
      {!internet && (
        <Aviso tom="aviso" titulo={emiteNota ? "Sem internet: a venda segue e a nota sai em contingência" : "Sem internet: a venda segue"}>
          Mesas, lançamentos e pagamentos funcionam normalmente.
          {notasNaFila > 0 && ` ${notas(notasNaFila)} na fila vão para a SEFAZ sozinhas quando a conexão voltar.`}
        </Aviso>
      )}
      {internet && notasNaFila > 0 && (
        <Aviso tom="aviso" titulo={`${notas(notasNaFila)} em contingência na fila`}>O PDV transmite sozinho; a venda segue normalmente.</Aviso>
      )}
      {notasRecusadas > 0 && (
        <Aviso tom="erro" titulo={`${notas(notasRecusadas)} em contingência ${notasRecusadas === 1 ? "recusada" : "recusadas"} pela SEFAZ`}>
          Abra Cupons no menu e chame o gestor.
        </Aviso>
      )}
    </>
  );
}
