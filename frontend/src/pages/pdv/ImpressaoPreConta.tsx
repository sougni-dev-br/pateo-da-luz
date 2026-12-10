import type { ReactNode } from "react";

import type { PreConta } from "../../api/pdv";
import { emTexto, centavos, reais } from "../../lib/dinheiro";
import { ondeEsta } from "./ondeEsta";
import { useFolhaImpressa } from "./useFolhaImpressa";

// Pré-conta em bobina de 80 mm. Não é documento fiscal: o rodapé diz isso com todas as letras.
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
                {quantidadeLegivel(item.quantidade, item.unidade)} {item.descricao}{item.cortesia ? " (cortesia)" : ""}
                {item.modificadores.map((m) => <div key={m.descricao} className="pc-mod">+ {m.descricao}</div>)}
              </td>
              <td className="pc-num">{reais(item.valorBruto)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="pc-totais">
        <div><dt>Subtotal</dt><dd>{reais(t.subtotal)}</dd></div>
        {centavos(t.cortesia ?? "0") > 0 && <div><dt>Cortesia</dt><dd>− {reais(t.cortesia ?? "0")}</dd></div>}
        {centavos(t.desconto) > centavos(t.cortesia ?? "0") && <div><dt>Desconto</dt><dd>− {reais(emTexto(centavos(t.desconto) - centavos(t.cortesia ?? "0")))}</dd></div>}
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

export function useImpressaoDaPreConta(): { imprimir: (conta: PreConta) => void; portal: ReactNode } {
  return useFolhaImpressa((conta: PreConta) => <FolhaDaPreConta conta={conta} />);
}
