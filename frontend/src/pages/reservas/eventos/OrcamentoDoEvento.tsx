// Orçamento: pacote, convidados, responsável, documento e a conta do total.
import { Pencil } from "lucide-react";
import type { ReactNode } from "react";

import type { Evento, FichaDoEvento, TotaisDoEvento } from "../../../api/reservationEvents";
import { Button, Money } from "../../../design-system";
import { diaBr } from "../formato";
import { EditarOrcamento } from "./EditarOrcamento";
import type { ControleDaSecao } from "./edicao";
import { linkSeguro } from "./formato";

type Props = { ficha: FichaDoEvento; podeEditar: boolean; editaValores: boolean; aviso: string | null; controle: ControleDaSecao };

export function OrcamentoDoEvento({ ficha, podeEditar, editaValores, aviso, controle }: Props) {
  const evento = ficha.event;
  const ativa = ficha.reservation.status !== "CANCELADA" && ficha.reservation.status !== "NO_SHOW";
  const podeCriar = podeEditar && ficha.reservation.isEventType && ativa;
  return (
    <section className="rs-secao" aria-labelledby="ev-orcamento-titulo">
      <div className="rs-secao-topo">
        <h3 id="ev-orcamento-titulo">Orçamento</h3>
        {evento && podeEditar && !controle.aberta && (
          <Button variant="secondary" size="sm" leadingIcon={<Pencil size={16} aria-hidden="true" />} disabled={controle.bloqueada} onClick={controle.onAbrir}>
            Editar orçamento
          </Button>
        )}
      </div>
      {aviso && <p className="rs-achado" role="status">{aviso}</p>}
      {controle.aberta ? (
        <EditarOrcamento ficha={ficha} editaValores={editaValores} controle={controle} />
      ) : evento ? (
        <Leitura evento={evento} />
      ) : (
        <>
          <p className="rs-vazio">Esta reserva ainda não tem orçamento.</p>
          {podeCriar && <div className="rs-botoes"><Button disabled={controle.bloqueada} onClick={controle.onAbrir}>Criar orçamento</Button></div>}
          {podeEditar && !ficha.reservation.isEventType && <p className="rs-sub">Só reservas de um tipo marcado como evento ganham orçamento.</p>}
          {podeEditar && !ativa && <p className="rs-sub">A reserva não está ativa: corrija a reserva antes.</p>}
        </>
      )}
    </section>
  );
}

function Leitura({ evento }: { evento: Evento }) {
  const link = linkSeguro(evento.documentUrl);
  return (
    <>
      <dl className="rs-ficha">
        <Dado rotulo="Pacote">{evento.packageName}</Dado>
        <Dado rotulo="Valor por pessoa">{evento.pricePerPerson != null && <Money value={evento.pricePerPerson} />}</Dado>
        <Dado rotulo="Mínimo garantido">{evento.minGuests !== null && `${evento.minGuests} pessoas`}</Dado>
        <Dado rotulo="Convidados confirmados">{evento.finalGuests !== null && `${evento.finalGuests} pessoas`}</Dado>
        <Dado rotulo="Confirmar convidados até">{evento.guestConfirmDeadline && diaBr(evento.guestConfirmDeadline)}</Dado>
        <Dado rotulo="Responsável">{evento.responsibleName}</Dado>
        <Dado rotulo="Documento">{link && <a className="rs-abrir" href={link} target="_blank" rel="noopener noreferrer">Abrir documento</a>}</Dado>
      </dl>
      {evento.menuDescription && <p className="ev-texto">{evento.menuDescription}</p>}
      {evento.totals && <Conta totais={evento.totals} />}
    </>
  );
}

function Conta({ totais }: { totais: TotaisDoEvento }) {
  return (
    <div className="rs-totais">
      <p><span>Pacote ({totais.billableGuests} pessoas cobradas)</span><Money value={totais.packageAmount} /></p>
      <p><span>Extras</span><Money value={totais.extrasAmount} /></p>
      {totais.discountAmount > 0 && <p><span>Desconto</span><Money value={-totais.discountAmount} /></p>}
      <p className="rs-total-final"><span>Total do evento</span>{totais.total === null ? <span>a definir</span> : <Money value={totais.total} />}</p>
    </div>
  );
}

/** Campo vazio não ocupa espaço na tela. */
function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div>
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </div>
  );
}
