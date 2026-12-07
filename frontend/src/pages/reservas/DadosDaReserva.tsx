// O que se sabe da reserva, para consulta rápida no atendimento.
import { MessageCircle, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { FichaDaReserva } from "../../api/reservations";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, Money } from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { ROTULO_DA_COMANDA, SINAL_OCULTO, textoDeCortesias } from "./cobranca";
import { ROTULO_DO_CANAL, ROTULO_DO_TURNO, composicaoDasPessoas, diaBr, digitosDoTelefone, telefoneLegivel, textoDePessoas } from "./formato";

type Props = { ficha: FichaDaReserva; aviso: string | null; podeEditar: boolean; bloqueado: boolean; onEditar: () => void };

/** Depois de salvar a edição, a tela volta no meio da página: a confirmação precisa aparecer. */
const trazerParaATela = (elemento: HTMLElement | null) => elemento?.scrollIntoView?.({ block: "center" });

export function DadosDaReserva({ ficha, aviso, podeEditar, bloqueado, onEditar }: Props) {
  const { customer, deposit } = ficha;
  const { user } = useSession();
  const temOrcamento = ficha.type.isEvent && hasPermission(user, "reservation-events", "view");
  const marcas = [
    ficha.needsHighChair && "Cadeirão", ficha.needsAccessibility && "Acessibilidade",
    ficha.bringsCake && "Traz bolo", ficha.needsDecoration && "Precisa de decoração",
  ].filter(Boolean).join(" · ");
  const contato = [ficha.onSiteContactName, ficha.onSiteContactPhone].filter(Boolean).join(" · ");

  return (
    <section className="rs-secao" aria-labelledby="rs-dados-titulo">
      <div className="rs-secao-topo">
        <h3 id="rs-dados-titulo">Dados da reserva</h3>
        {podeEditar && <Button variant="secondary" size="sm" leadingIcon={<Pencil size={16} aria-hidden="true" />} disabled={bloqueado} onClick={onEditar}>Editar reserva</Button>}
      </div>
      {aviso && <div ref={trazerParaATela}><Alert tone="success" role="status">{aviso}</Alert></div>}
      <dl className="rs-ficha">
        <Dado rotulo="Telefone">
          {telefoneLegivel(customer.phone)}
          {customer.phone && customer.isWhatsapp && (
            <a className="ds-button ds-button-secondary ds-button-sm rs-link" href={`https://wa.me/${digitosDoTelefone(customer.phone)}`} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={16} aria-hidden="true" /> Abrir WhatsApp
            </a>
          )}
        </Dado>
        <Dado rotulo="Tipo"><span className="rs-tipo"><span className="rs-cor" style={{ background: ficha.type.color }} aria-hidden="true" />{ficha.type.name}</span></Dado>
        <Dado rotulo="Quando">{[diaBr(ficha.date), ROTULO_DO_TURNO[ficha.shift], ficha.arrivalTime].filter(Boolean).join(" · ")}</Dado>
        <Dado rotulo="Pessoas previstas">{textoDePessoas(ficha.expectedPeople)} ({composicaoDasPessoas(ficha)})</Dado>
        <Dado rotulo="Ambiente">{ficha.area?.name}</Dado>
        <Dado rotulo="Mesas">{ficha.tables}</Dado>
        <Dado rotulo="Canal">{ficha.channel && ROTULO_DO_CANAL[ficha.channel]}</Dado>
        <Dado rotulo="Ocasião">{ficha.occasion}</Dado>
        <Dado rotulo="Contato no local">{contato}</Dado>
        <Dado rotulo="Restrições alimentares">{ficha.dietaryRestrictions}</Dado>
        <Dado rotulo="Preparar">{marcas}</Dado>
        <Dado rotulo="Observações">{ficha.notes}</Dado>
        <Dado rotulo="Comanda">{ficha.billingMode && ROTULO_DA_COMANDA[ficha.billingMode]}</Dado>
        <Dado rotulo="Sinal">
          {ficha.depositHidden && SINAL_OCULTO}
          {deposit && (
            <>
              <Money value={deposit.amount} /> em {diaBr(deposit.date)}
              {deposit.methodLabel && ` · ${deposit.methodLabel}`}
              {deposit.notes && ` · ${deposit.notes}`}
            </>
          )}
        </Dado>
        <Dado rotulo="Cortesias">{[ficha.courtesyPeople ? textoDeCortesias(ficha.courtesyPeople) : "", ficha.courtesyNotes].filter(Boolean).join(" · ")}</Dado>
        <Dado rotulo="Registrada por">{ficha.createdByName}</Dado>
        <Dado rotulo="Confirmada por">{ficha.confirmedByName}</Dado>
      </dl>
      {temOrcamento && (
        <div className="rs-botoes">
          <Link className="ds-button ds-button-secondary ds-button-md rs-link" to={`/reservas/eventos/${encodeURIComponent(ficha.id)}`}>Orçamento do evento</Link>
        </div>
      )}
    </section>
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
