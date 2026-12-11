// Comprovante do fechamento de um caixa, em bobina de 80 mm. Só sai depois da conferência: tem o esperado.
import { ROTULO_FORMA, type CaixaDoTurno, type CaixasDoTurno, type Forma, type Movimento } from "../../api/pdv";
import { centavos, reais } from "../../lib/dinheiro";
import { useFolhaImpressa } from "./useFolhaImpressa";

export type DadosDoFechamento = { turno: CaixasDoTurno["turno"]; caixa: CaixaDoTurno };

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
const emReais = (valores: string[]) => reais(valores.reduce((s, v) => s + centavos(v), 0));

function Movimentos({ titulo, itens }: { titulo: string; itens: Movimento[] }) {
  return (
    <>
      <h2>{titulo}</h2>
      <dl className="pc-totais">
        {itens.map((m) => <div key={m.id}><dt>{quando(m.em)} · {m.motivo}</dt><dd>{reais(m.valor)}</dd></div>)}
        <div className="pc-total"><dt>Total</dt><dd>{emReais(itens.map((m) => m.valor))}</dd></div>
      </dl>
    </>
  );
}

export function FolhaDoFechamento({ turno, caixa }: DadosDoFechamento) {
  const { contagens, movimentos, recebido = {} } = caixa.conferencia!;
  const formas = Object.entries(recebido) as Array<[Forma, string]>;
  const dia = turno.dataOperacional?.split("-").reverse().join("/");
  return (
    <article className="pc-folha">
      <header>
        <p className="pc-marca">Pateo da Luz</p>
        <h1>Fechamento · {caixa.nome}</h1>
        <p>{turno.numero}º turno de {dia}</p>
        <p>Aberto {quando(caixa.abertoEm)}{caixa.responsavel ? ` · ${caixa.responsavel}` : ""}</p>
        <p>Entregue {quando(caixa.entregueEm)} · {caixa.entreguePor ?? "—"}</p>
        <p>Conferido {quando(caixa.conferidoEm)} · {caixa.conferidoPor ?? "—"}</p>
      </header>
      <dl className="pc-totais"><div><dt>Fundo de troco (abertura)</dt><dd>{reais(caixa.fundoTroco)}</dd></div></dl>
      <h2>Recebido em vendas</h2>
      <dl className="pc-totais">
        {formas.map(([forma, valor]) => <div key={forma}><dt>{ROTULO_FORMA[forma]}</dt><dd>{reais(valor)}</dd></div>)}
        <div className="pc-total"><dt>Total</dt><dd>{emReais(formas.map(([, v]) => v))}</dd></div>
      </dl>
      <Movimentos titulo="Suprimentos" itens={movimentos.filter((m) => m.tipo === "SUPRIMENTO")} />
      <Movimentos titulo="Sangrias" itens={movimentos.filter((m) => m.tipo === "SANGRIA")} />
      <h2>Conferência</h2>
      <dl className="pc-totais">
        {contagens.map((c) => (
          <div key={c.forma}>
            <dt>{ROTULO_FORMA[c.forma]}: esperado {reais(c.esperado)}, contado {reais(c.contadoConferencia ?? c.contado)}{c.contadoConferencia ? ` (recontado; entregue ${reais(c.contado)})` : ""}</dt>
            <dd>{reais(c.diferenca)}</dd>
          </div>
        ))}
        <div className="pc-total"><dt>Diferença</dt><dd>{emReais(contagens.map((c) => c.diferenca))}</dd></div>
      </dl>
      {caixa.justificativaDiferenca && <p>Justificativa: {caixa.justificativaDiferenca}</p>}
      {caixa.observacao && <p>Observação: {caixa.observacao}</p>}
      <p className="pc-assinatura">Quem entregou</p>
      <p className="pc-assinatura">Quem conferiu</p>
      <footer>NÃO É DOCUMENTO FISCAL</footer>
    </article>
  );
}

export const useImpressaoDoFechamento = () => useFolhaImpressa((dados: DadosDoFechamento) => <FolhaDoFechamento {...dados} />);
