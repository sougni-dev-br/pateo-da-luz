import { useState, type ReactNode } from "react";
import type { EventSearchResult } from "../../../api/client";
import { Table } from "../../../design-system";
import { nomeDaEdicao, quando, reais } from "./formato";

type Props = { edicoes: EventSearchResult[]; cartao: (r: EventSearchResult, aberto: boolean) => ReactNode };

/** Quanto a média de almoços por dia mudou em relação à edição anterior. */
function variacao(atual: EventSearchResult, anterior: EventSearchResult | undefined): string | null {
  const a = atual.almoco.mediaPorDia;
  const b = anterior?.almoco.mediaPorDia;
  if (a === null || !b) return null;
  const p = Math.round(((a - b) / b) * 100);
  return `${p > 0 ? "+" : ""}${p}%`;
}

// O mesmo evento todo ano, só muda a edição: uma linha por edição para comparar, e o
// detalhe da edição escolhida embaixo.
export function ComparativoEdicoes({ edicoes, cartao }: Props) {
  // Abre a mais recente que já tem movimento; a próxima, que ainda vai acontecer, não tem o que mostrar.
  const inicial = (edicoes.find((e) => e.diasComMovimento > 0) ?? edicoes[0]).editionId;
  const [escolhida, setEscolhida] = useState(inicial);
  const atual = edicoes.find((e) => e.editionId === escolhida) ?? edicoes[0];
  const nome = atual.seriesName;

  return (
    <section className="evt-comparativo" aria-label={`Edições de ${nome}`}>
      <h3>{nome} <small>{edicoes.length} edições</small></h3>
      <Table>
        <Table.Head>
          <Table.Row>
            <Table.Th>Edição</Table.Th>
            <Table.Th>Quando</Table.Th>
            <Table.Th align="right">Dias</Table.Th>
            <Table.Th align="right">Almoços</Table.Th>
            <Table.Th align="right">Por dia</Table.Th>
            <Table.Th align="right">Almoço (sem 10%)</Table.Th>
            <Table.Th align="right">Jantares</Table.Th>
            <Table.Th align="right">Jantar (sem 10%)</Table.Th>
          </Table.Row>
        </Table.Head>
        <Table.Body>
          {edicoes.map((e, i) => {
            const mudou = variacao(e, edicoes[i + 1]);
            return (
              <Table.Row key={e.editionId} className={`evt-linha-clicavel${e.editionId === atual.editionId ? " evt-linha-escolhida" : ""}`} onClick={() => setEscolhida(e.editionId)}>
                <Table.Td>
                  <button type="button" className="evt-link" aria-pressed={e.editionId === atual.editionId} onClick={(ev) => { ev.stopPropagation(); setEscolhida(e.editionId); }}>
                    {nomeDaEdicao(e.title, e.startDate)}
                  </button>
                  {e.coligados.length > 0 && <small className="evt-origem-tag">coligação</small>}
                </Table.Td>
                <Table.Td>{quando(e.startDate, e.endDate)}</Table.Td>
                <Table.Td align="right">{e.totalDias}</Table.Td>
                <Table.Td align="right"><strong>{e.almoco.pessoas ?? "—"}</strong></Table.Td>
                <Table.Td align="right">{e.almoco.mediaPorDia ?? "—"}{mudou && <small className="evt-variacao"> {mudou}</small>}</Table.Td>
                <Table.Td align="right">{reais(e.almoco.valor)}</Table.Td>
                <Table.Td align="right"><strong>{e.jantar.pessoas ?? "—"}</strong></Table.Td>
                <Table.Td align="right">{reais(e.jantar.valor)}</Table.Td>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>
      <p className="evt-contagem">A porcentagem compara os almoços por dia com a edição anterior da lista. Toque numa edição para ver o detalhe.</p>
      {cartao(atual, false)}
    </section>
  );
}
