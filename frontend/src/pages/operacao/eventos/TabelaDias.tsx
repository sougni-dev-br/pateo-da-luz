import type { EventDayDetail } from "../../../api/client";
import { Table } from "../../../design-system";
import { MODALIDADE, centavos, diaDaSemana, diaDoEvento, diaMes, ehFimDeSemana, nomeDoBuffet, reais, ticket } from "./formato";

/** O dia a dia de uma edição: almoço, jantar, buffet, quem dividiu a data e o comentário. */
export function TabelaDias({ dias, onAbrir }: { dias: EventDayDetail[]; onAbrir: (seriesId: string) => void }) {
  return (
    <Table>
      <Table.Head>
        <Table.Row>
          <Table.Th>Dia</Table.Th>
          <Table.Th align="right">Almoços</Table.Th>
          <Table.Th align="right">Almoço (sem 10%)</Table.Th>
          <Table.Th align="right">Ticket almoço</Table.Th>
          <Table.Th align="right">Jantares</Table.Th>
          <Table.Th align="right">Jantar (sem 10%)</Table.Th>
          <Table.Th align="right">Ticket jantar</Table.Th>
          <Table.Th align="right">Buffet</Table.Th>
          <Table.Th>Junto com</Table.Th>
          <Table.Th align="left" minWidth={240}>Comentário do dia</Table.Th>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {dias.map((d) => (
          <Table.Row key={d.date}>
            <Table.Td>
              <span className={`evt-ficha-dia${ehFimDeSemana(d.date) ? " evt-dia-fds" : ""}`}>
                <strong>{diaMes(d.date)}</strong> {diaDaSemana(d.date)}
                <small>{diaDoEvento(d.dia, d.totalDias)}{d.startTime && d.endTime ? ` · ${d.startTime}–${d.endTime}` : ""}</small>
              </span>
            </Table.Td>
            <Table.Td align="right"><strong>{d.realizado?.almocos ?? "—"}</strong></Table.Td>
            <Table.Td align="right">{reais(d.realizado?.valorAlmoco)}</Table.Td>
            <Table.Td align="right">{ticket(d.realizado?.valorAlmoco ?? null, d.realizado?.almocos ?? null)}</Table.Td>
            <Table.Td align="right"><strong>{d.realizado?.jantares ?? "—"}</strong></Table.Td>
            <Table.Td align="right">{reais(d.realizado?.valorJantar)}</Table.Td>
            <Table.Td align="right">{ticket(d.realizado?.valorJantar ?? null, d.realizado?.jantares ?? null)}</Table.Td>
            <Table.Td align="right">
              {d.buffetCobrado ? (
                <span title={d.buffetCobrado.outros.length ? `Também: ${d.buffetCobrado.outros.map((o) => `${nomeDoBuffet(o.produto)} ${centavos(o.preco)}`).join(", ")}` : undefined}>
                  {centavos(d.buffetCobrado.principal.preco)} <small className="evt-pdv">PDV</small>
                </span>
              ) : d.buffetPrice ? centavos(d.buffetPrice) : <span className="evt-sem">—</span>}
            </Table.Td>
            <Table.Td>
              {d.outrosEventos.length === 0 ? <span className="evt-sem">só este</span> : d.outrosEventos.map((o) => (
                <button key={o.seriesId} type="button" className="evt-link evt-link-pequeno" onClick={() => onAbrir(o.seriesId)}>{o.seriesName}</button>
              ))}
            </Table.Td>
            <Table.Td>
              <span className="evt-comentario">
                {(d.modalidadePdv ?? d.serviceMode) && <em>{MODALIDADE[(d.modalidadePdv ?? d.serviceMode)!]}{d.modalidadePdv ? " (PDV)" : ""}</em>}
                {d.notes ?? (d.modalidadePdv ?? d.serviceMode ? null : <span className="evt-sem">—</span>)}
              </span>
            </Table.Td>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}
