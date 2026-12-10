import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { PreConta } from "../../api/pdv";
import { centavos, reais } from "../../lib/dinheiro";
import { ondeEsta } from "./ondeEsta";

// Pré-conta em bobina de 80 mm. Não é documento fiscal: o rodapé diz isso com todas as letras.
const CLASSE_IMPRIMINDO = "imprimindo-pre-conta";

const quantidadeLegivel = (q: string, unidade: string) => {
  const n = Number(q);
  return unidade === "KG" ? `${n.toLocaleString("pt-BR", { minimumFractionDigits: 3 })} kg` : `${n.toLocaleString("pt-BR")}x`;
};

export function FolhaDaPreConta({ conta }: { conta: PreConta }) {
  const ativos = conta.itens.filter((i) => i.status === "ATIVO");
  const t = conta.totais;
  const local = ondeEsta({ mesa: conta.comanda.mesa?.numero ?? null, cartao: conta.comanda.cartao, numero: conta.comanda.numero });
  return (
    <article className="pc-folha">
      <header>
        <p className="pc-marca">Pateo da Luz</p>
        <h1>Pré-conta · {local}</h1>
        <p>{new Date(conta.emitidaEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {conta.comanda.pessoas} pessoa(s)</p>
      </header>
      <table>
        <tbody>
          {ativos.map((item) => (
            <tr key={item.id}>
              <td>
                {quantidadeLegivel(item.quantidade, item.unidade)} {item.descricao}
                {item.modificadores.map((m) => <div key={m.descricao} className="pc-mod">+ {m.descricao}</div>)}
              </td>
              <td className="pc-num">{reais(item.valorBruto)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="pc-totais">
        <div><dt>Subtotal</dt><dd>{reais(t.subtotal)}</dd></div>
        {centavos(t.desconto) > 0 && <div><dt>Desconto</dt><dd>− {reais(t.desconto)}</dd></div>}
        {centavos(t.acrescimo) > 0 && <div><dt>Acréscimo</dt><dd>{reais(t.acrescimo)}</dd></div>}
        {centavos(t.taxaServico) > 0 && <div><dt>Serviço ({Number(conta.taxaServicoPercentual).toLocaleString("pt-BR")}%, opcional)</dt><dd>{reais(t.taxaServico)}</dd></div>}
        <div className="pc-total"><dt>Total</dt><dd>{reais(t.total)}</dd></div>
        {centavos(conta.situacao.pago) > 0 && <div><dt>Já pago</dt><dd>{reais(conta.situacao.pago)}</dd></div>}
        {centavos(conta.situacao.pago) > 0 && <div className="pc-total"><dt>A pagar</dt><dd>{reais(conta.situacao.restante)}</dd></div>}
      </dl>
      {conta.divisao.pessoas > 1 && (
        <p className="pc-divisao">Dividido por {conta.divisao.pessoas}: {conta.divisao.porPessoa.map((v) => reais(v)).join(" · ")}</p>
      )}
      <footer>NÃO É DOCUMENTO FISCAL · confira antes de pagar</footer>
    </article>
  );
}

/** Mesmo padrão da folha da requisição: portal fora da tela, classe no body só enquanto imprime. */
export function useImpressaoDaPreConta(): { imprimir: (conta: PreConta) => void; portal: ReactNode } {
  const [conta, setConta] = useState<PreConta | null>(null);

  useEffect(() => {
    if (!conta) return;
    document.body.classList.add(CLASSE_IMPRIMINDO);
    const encerrar = () => {
      document.body.classList.remove(CLASSE_IMPRIMINDO);
      window.removeEventListener("afterprint", encerrar);
      setConta(null);
    };
    window.addEventListener("afterprint", encerrar);
    const modoImpressao = window.matchMedia?.("print");
    const aoMudarModo = (e: MediaQueryListEvent) => { if (!e.matches) encerrar(); };
    modoImpressao?.addEventListener?.("change", aoMudarModo);
    const quadro = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(quadro);
      window.removeEventListener("afterprint", encerrar);
      modoImpressao?.removeEventListener?.("change", aoMudarModo);
      document.body.classList.remove(CLASSE_IMPRIMINDO);
    };
  }, [conta]);

  const imprimir = useCallback((proxima: PreConta) => setConta(proxima), []);
  const portal = conta ? createPortal(<div className="pc-raiz"><FolhaDaPreConta conta={conta} /></div>, document.body) : null;
  return { imprimir, portal };
}
