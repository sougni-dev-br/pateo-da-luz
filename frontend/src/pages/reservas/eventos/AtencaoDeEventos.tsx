// Prazos de confirmação de convidados e parcelas vencendo, dentro da antecedência configurada.
import { Link } from "react-router-dom";

import { getAlertasDeEventos, type ParcelaEmAlerta, type PrazoDeConvidados } from "../../../api/reservationEvents";
import { Money } from "../../../design-system";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { diaBr, diaCurto } from "../formato";
import { useCarga } from "../useCarga";
import { enderecoDoEvento, nomeDaParcela } from "./formato";

const textoDoPrazo = (p: PrazoDeConvidados) =>
  p.overdue ? `Confirmação de convidados vencida em ${diaCurto(p.deadline)}` : `Confirmar convidados até ${diaCurto(p.deadline)}`;
const textoDaParcela = (p: ParcelaEmAlerta) => `${nomeDaParcela(p.kind, p.sequence)} ${p.overdue ? "venceu" : "vence"} em ${diaCurto(p.dueDate)}`;

export function AtencaoDeEventos() {
  const { dados, erro, recarregar } = useCarga(getAlertasDeEventos);
  if (erro) return <FalhaDeCarga mensagem={erro} onTentar={recarregar} />;
  if (!dados) return null;
  const { guestDeadlines: prazos, installments: parcelas } = dados;
  const nota = parcelas === null && <p className="rs-sub">Parcelas não exibidas: sem permissão para ver os valores de eventos.</p>;
  // Nada vencendo: a caixa de atenção não aparece; fica só a explicação do que não é mostrado.
  if (prazos.length === 0 && !parcelas?.length) return nota || null;
  const itens = [
    ...prazos.map((p) => ({ chave: `p-${p.reservationId}`, r: p, atrasado: p.overdue, texto: textoDoPrazo(p), valor: null as number | null })),
    ...(parcelas ?? []).map((p) => ({ chave: `i-${p.installmentId}`, r: p, atrasado: p.overdue, texto: textoDaParcela(p), valor: p.amount })),
  ];
  return (
    <section className="rs-secao ev-atencao" aria-labelledby="ev-atencao-titulo">
      <h3 id="ev-atencao-titulo">Atenção</h3>
      <ul className="ev-linhas ev-linhas--rolagem">
        {itens.map(({ chave, r, atrasado, texto, valor }) => (
          <li key={chave} className={`ev-linha${atrasado ? " ev-linha--atrasada" : ""}`}>
            <span className="ev-linha-texto">
              <strong><Link className="rs-abrir" to={enderecoDoEvento(r.reservationId)}>{r.customerName}</Link></strong>
              <small>{texto} · evento em {diaBr(r.date)}</small>
            </span>
            {valor !== null && <Money value={valor} />}
          </li>
        ))}
      </ul>
      {nota}
    </section>
  );
}
