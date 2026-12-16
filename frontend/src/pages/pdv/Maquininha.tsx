// Cartão e vale: em qual aparelho passou (para conferir o dia com o extrato de cada um), NSU e autorização.
import { CreditCard } from "lucide-react";
import { useState } from "react";

import type { Forma, MaquininhaDoCatalogo, NovoPagamento } from "../../api/pdv";
import { Campo } from "../../ui/Campo";
import { FormaPagamentoTile } from "../../ui/FormaPagamentoTile";

const NA_MAQUININHA: ReadonlySet<Forma> = new Set(["CREDITO", "DEBITO", "VALE_REFEICAO", "VALE_ALIMENTACAO"]);

type Detalhes = { erro: string } | Pick<NovoPagamento, "maquininhaId" | "nsu" | "autorizacao">;

type JaRegistrado = { maquininhaId?: string | null; nsu?: string | null; autorizacao?: string | null };

/** `registrado`: na correção de um pagamento, os campos abrem com o que está gravado. */
export function useMaquininha(maquininhas: MaquininhaDoCatalogo[], registrado: JaRegistrado = {}) {
  const [maquininhaId, setMaquininhaId] = useState(registrado.maquininhaId ?? "");
  const [nsu, setNsu] = useState(registrado.nsu ?? "");
  const [autorizacao, setAutorizacao] = useState(registrado.autorizacao ?? "");
  // Com um aparelho só não se pergunta: o servidor o assume.
  const pergunta = maquininhas.length > 1;

  const detalhes = (forma: Forma): Detalhes => {
    if (!NA_MAQUININHA.has(forma)) return {};
    if (pergunta && !maquininhas.some((m) => m.id === maquininhaId)) return { erro: "Escolha em qual maquininha o cartão passou." };
    return { maquininhaId: pergunta ? maquininhaId : undefined, nsu: nsu.trim() || undefined, autorizacao: autorizacao.trim() || undefined };
  };
  // Cada pagamento pergunta de novo: o aparelho anterior, já marcado, viraria registro errado.
  const limpar = () => {
    setMaquininhaId("");
    setNsu("");
    setAutorizacao("");
  };
  return { maquininhas, pergunta, maquininhaId, setMaquininhaId, nsu, setNsu, autorizacao, setAutorizacao, detalhes, limpar };
}

export function CamposDaMaquininha({ forma, maquina }: { forma: Forma; maquina: ReturnType<typeof useMaquininha> }) {
  if (!NA_MAQUININHA.has(forma)) return null;
  return (
    <>
      {maquina.pergunta && (
        <fieldset className="pdv-formas">
          <legend>Em qual maquininha?</legend>
          {maquina.maquininhas.map((m) => (
            <FormaPagamentoTile key={m.id} rotulo={m.nome} icone={<CreditCard size={22} aria-hidden />}
              selecionada={maquina.maquininhaId === m.id} aoEscolher={() => maquina.setMaquininhaId(m.id)} />
          ))}
        </fieldset>
      )}
      <details className="pdv-detalhes">
        <summary>NSU e autorização <small className="pdv-muted">(opcional)</small></summary>
        <div className="pdv-linha-campos">
          <Campo rotulo="NSU (opcional)" value={maquina.nsu} maxLength={30} autoComplete="off" onChange={(e) => maquina.setNsu(e.target.value)} />
          <Campo rotulo="Autorização (opcional)" value={maquina.autorizacao} maxLength={30} autoComplete="off" onChange={(e) => maquina.setAutorizacao(e.target.value)} />
        </div>
      </details>
    </>
  );
}
