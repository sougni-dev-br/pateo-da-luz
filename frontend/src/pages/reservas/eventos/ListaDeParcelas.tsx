import type { Parcela, ParcelasDoEvento } from "../../../api/reservationEvents";
import { ObservacaoExpansivel } from "../../../components/ObservacaoExpansivel";
import { Button, Money, StatusBadge } from "../../../design-system";
import { diaBr } from "../formato";
import { SITUACAO_DA_PARCELA, nomeDaParcela } from "./formato";

export type AcoesDeParcela = {
  /** `null` = a pessoa não pode, ou o evento está fechado para isso. */
  baixar: ((p: Parcela) => void) | null;
  editar: ((p: Parcela) => void) | null;
  cancelar: ((p: Parcela) => void) | null;
  estornar: ((p: Parcela) => void) | null;
  travadas: boolean;
};

export function ListaDeParcelas({ parcelas, acoes }: { parcelas: Parcela[]; acoes: AcoesDeParcela }) {
  return (
    <ul className="ev-linhas" aria-label="Parcelas">
      {parcelas.map((p) => <Linha key={p.id} p={p} acoes={acoes} />)}
    </ul>
  );
}

function Linha({ p, acoes }: { p: Parcela; acoes: AcoesDeParcela }) {
  const situacao = SITUACAO_DA_PARCELA(p);
  const nome = nomeDaParcela(p.kind, p.sequence);
  const sinal = p.kind === "SINAL";
  const botao = (rotulo: string, acao: ((p: Parcela) => void) | null, variante: "primary" | "secondary" = "secondary") => {
    const alvo = rotulo === "Dar baixa" ? (sinal ? "no sinal" : `na parcela ${p.sequence}`) : (sinal ? "sinal" : `parcela ${p.sequence}`);
    return acao && <Button size="sm" variant={variante} disabled={acoes.travadas} aria-label={`${rotulo} ${alvo}`} onClick={() => acao(p)}>{rotulo}</Button>;
  };
  const pendente = p.status === "PENDENTE";
  return (
    <li className="ev-parcela">
      <span className="ev-linha-texto">
        <strong>{nome}</strong>
        <small>
          vence {diaBr(p.dueDate)}
          {p.paidDate && ` · paga em ${diaBr(p.paidDate)}`}
          {p.paymentMethodName && ` · ${p.paymentMethodName}`}
        </small>
      </span>
      <StatusBadge tone={situacao.tom}>{situacao.rotulo}</StatusBadge>
      <Money value={p.amount} />
      {p.notes && <ObservacaoExpansivel sobre={nome} linhas={[p.notes]} />}
      <span className="ev-parcela-acoes">
        {pendente && botao("Dar baixa", acoes.baixar, "primary")}
        {pendente && botao("Editar", acoes.editar)}
        {pendente && botao("Cancelar", acoes.cancelar)}
        {p.status === "PAGO" && botao("Estornar", acoes.estornar)}
      </span>
    </li>
  );
}

export function TotaisDasParcelas({ dados }: { dados: ParcelasDoEvento }) {
  const { totals: t, reservationDeposit: sinal } = dados;
  return (
    <div className="rs-totais">
      <p><span>Total do evento</span>{t.total === null ? <span>a definir</span> : <Money value={t.total} />}</p>
      <p><span>Em parcelas</span><Money value={t.scheduled} /></p>
      {t.unscheduled !== null && <p><span>Sem parcela</span><Money value={t.unscheduled} /></p>}
      <p><span>Já pago</span><Money value={t.paid} /></p>
      {sinal && (
        <p className="rs-sub">
          Sinal anotado na reserva: <Money value={sinal.amount} /> em {diaBr(sinal.date)}{sinal.methodLabel ? ` · ${sinal.methodLabel}` : ""} (já conta como pago)
        </p>
      )}
      <p className="rs-total-final"><span>Falta receber</span>{t.balance === null ? <span>a definir</span> : <Money value={t.balance} />}</p>
    </div>
  );
}
