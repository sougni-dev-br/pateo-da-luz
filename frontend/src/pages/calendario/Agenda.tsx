import type { CalendarLayer, CalendarView } from "../../api/client";
import { Button } from "../../design-system";
import type { AbrirAnotacao } from "./ConteudoDoDia";
import { DiaNaLista } from "./ListaDeDias";
import { diasComConteudo } from "./visoes";

type Props = {
  visao: CalendarView; dias: string[]; escondidas: CalendarLayer[]; aoAbrirDia: (data: string) => void; aoAbrirAnotacao: AbrirAnotacao;
  comAnteriores: boolean; aoAlternarAnteriores: () => void;
};

/** O mês em lista, só com os dias que têm algo. No mês corrente começa em hoje. */
export function Agenda({ visao, dias, escondidas, aoAbrirDia, aoAbrirAnotacao, comAnteriores, aoAlternarAnteriores }: Props) {
  const comConteudo = diasComConteudo(visao, dias, escondidas);
  const mesCorrente = dias.includes(visao.hoje);
  const anteriores = mesCorrente ? comConteudo.filter((d) => d.data < visao.hoje) : [];
  const visiveis = mesCorrente && !comAnteriores ? comConteudo.filter((d) => d.data >= visao.hoje) : comConteudo;
  return (
    <div className="cal-agenda">
      {anteriores.length > 0 && (
        <Button variant="secondary" size="sm" className="cal-anteriores" aria-expanded={comAnteriores} onClick={aoAlternarAnteriores}>
          {comAnteriores ? "Esconder dias anteriores" : `Mostrar dias anteriores (${anteriores.length})`}
        </Button>
      )}
      {visiveis.map((d) => <DiaNaLista key={d.data} data={d.data} resumo={d.resumo} hoje={visao.hoje} aoAbrirDia={aoAbrirDia} aoAbrirAnotacao={aoAbrirAnotacao} />)}
      {visiveis.length === 0 && <p className="cal-nota">{mesCorrente && !comAnteriores ? "Nada marcado daqui até o fim do mês nas camadas visíveis." : "Nada marcado neste mês nas camadas visíveis."}</p>}
    </div>
  );
}
