import { useCallback, useEffect, useState } from "react";

import { ApiError } from "../../api/client";
import { pdv, type AcaoPdv, type ChavePdv, type EuNoPdv } from "../../api/pdv";
import { mensagemDe } from "./useAcao";

/** Recusas do GET /pdv/eu que impedem usar o PDV: a tela mostra a mensagem no lugar dos botões. */
export type CodigoDeRecusa = "CONTA_SEM_PESSOA" | "PESSOA_DESLIGADA" | "MUST_CHANGE_PASSWORD";
export type ErroDoEu = { mensagem: string; codigo: CodigoDeRecusa | null };

const CODIGOS: readonly string[] = ["CONTA_SEM_PESSOA", "PESSOA_DESLIGADA", "MUST_CHANGE_PASSWORD"];

function erroDoEu(e: unknown): ErroDoEu {
  const codigo = e instanceof ApiError && typeof e.body?.code === "string" && CODIGOS.includes(e.body.code) ? (e.body.code as CodigoDeRecusa) : null;
  return { mensagem: mensagemDe(e), codigo };
}

/** A mesma regra do ERP: ver exige `view`; as outras ações valem com a própria ação ou com `admin`. */
export function podeNoPdv(eu: EuNoPdv | null, chave: ChavePdv, acao: AcaoPdv): boolean {
  const permissao = eu?.permissoes[chave];
  if (!permissao) return false;
  return acao === "view" ? permissao.view : permissao.admin || permissao[acao];
}

/**
 * Quem sou eu dentro do PDV. O que a pessoa pode fazer aqui vem da pessoa do PDV ligada à conta do ERP,
 * e não da permissão do ERP. Enquanto carrega, `pode` responde false: nenhum botão aparece para depois sumir.
 */
export function useEuNoPdv() {
  const [eu, setEu] = useState<EuNoPdv | null>(null);
  const [erro, setErro] = useState<ErroDoEu | null>(null);
  const [carregando, setCarregando] = useState(true);

  const recarregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      setEu(await pdv.eu());
    } catch (e) {
      setEu(null);
      setErro(erroDoEu(e));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    let vivo = true;
    pdv.eu()
      .then((lido) => { if (vivo) setEu(lido); })
      .catch((e: unknown) => { if (vivo) setErro(erroDoEu(e)); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, []);

  const pode = useCallback((chave: ChavePdv, acao: AcaoPdv) => podeNoPdv(eu, chave, acao), [eu]);
  return { carregando, erro, eu, pode, recarregar };
}
