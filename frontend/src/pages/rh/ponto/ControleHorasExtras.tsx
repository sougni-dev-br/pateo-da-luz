// Ponto → Horas extras: o que o Ponto apurou, o que foi para a lista de pagamento e o que o contador pôs na folha,
// pessoa por pessoa, com o saldo do banco e a data em que o crédito mais antigo vence.
import { useEffect, useState } from "react";
import { type LinhaControleHoras, type SituacaoControle, getControleHorasExtras, type ControleHorasExtras as Dados } from "../../../api/client";
import { Alert, EmptyState, StatusBadge } from "../../../design-system";
import { MESES, fmtMin } from "./pontoFormato";

const SITUACOES: Record<SituacaoControle, { rotulo: string; tom: "success" | "danger" | "info" | "warning" | "neutral"; ordem: number }> = {
  DIVERGE: { rotulo: "Diferença", tom: "danger", ordem: 0 },
  PONTO_ABERTO: { rotulo: "Ponto aberto", tom: "warning", ordem: 1 },
  AGUARDANDO_LISTA: { rotulo: "Aguardando fechar a gorjeta", tom: "info", ordem: 2 },
  AGUARDANDO_EXTRATO: { rotulo: "Aguardando extrato", tom: "info", ordem: 3 },
  CONFERIR: { rotulo: "Conferir", tom: "warning", ordem: 1 },
  CONFERE: { rotulo: "Confere", tom: "success", ordem: 4 },
  SEM_HORAS: { rotulo: "Sem horas no mês", tom: "neutral", ordem: 5 },
};

const DIAS_DE_ALERTA = 60;

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const mesBr = (chave: string) => `${MESES[Number(chave.slice(5, 7)) - 1]}/${chave.slice(0, 4)}`;

export function prazoDoCredito(vence: string, hoje = new Date()): "vencido" | "perto" | "ok" {
  const dias = Math.floor((Date.parse(`${vence}T00:00:00Z`) - Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())) / 86_400_000);
  if (dias < 0) return "vencido";
  return dias <= DIAS_DE_ALERTA ? "perto" : "ok";
}

function Horas({ h, pendente }: { h: { extraMin: number; noturnoMin: number } | null; pendente?: string }) {
  if (pendente) return <span className="po-sub">{pendente}</span>;
  if (!h) return <><span aria-hidden="true">—</span><span className="po-sr">não consta</span></>;
  return (
    <>
      <span className="po-destaque">{fmtMin(h.extraMin)}</span>
      {h.noturnoMin > 0 ? <span className="po-sub">noturno {fmtMin(h.noturnoMin)}</span> : null}
    </>
  );
}

function Banco({ banco }: { banco: LinhaControleHoras["banco"] }) {
  if (!banco) return <span className="po-sub">sem Ponto fechado</span>;
  const credito = banco.creditoMaisAntigo;
  const prazo = credito ? prazoDoCredito(credito.vence) : null;
  return (
    <>
      <span className={banco.saldoMin < 0 ? "po-negativo" : "po-destaque"}>
        {banco.saldoMin < 0 ? <span className="po-sr">deve </span> : null}
        {fmtMin(banco.saldoMin)}
      </span>
      {credito ? (
        <span className={prazo === "ok" ? "po-sub" : "po-sub po-sub--aviso"}>
          {fmtMin(credito.minutos)} de {mesBr(credito.mes)} {prazo === "vencido" ? "venceu em" : "vence em"} {dataBr(credito.vence)}
        </span>
      ) : null}
    </>
  );
}

export function ControleHorasExtras({ year, month }: { year: number; month: number }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [soPendentes, setSoPendentes] = useState(false);

  useEffect(() => {
    const controle = new AbortController();
    setDados(null);
    setErro(null);
    getControleHorasExtras(year, month, controle.signal)
      .then(setDados)
      .catch((e) => {
        if (!controle.signal.aborted) setErro(e instanceof Error ? e.message : "Não consegui carregar o controle.");
      });
    return () => controle.abort();
  }, [year, month]);

  if (erro) return <Alert tone="error" role="alert">{erro}</Alert>;
  if (!dados) return <p className="po-ajuda" role="status">Carregando…</p>;
  if (dados.pessoas.length === 0) {
    return <EmptyState title="Nenhuma hora extra neste mês" description="Feche o Ponto do mês, a apuração da gorjeta ou importe o extrato da folha para comparar." />;
  }

  const contar = (s: SituacaoControle) => dados.pessoas.filter((p) => p.situacao === s).length;
  const diferencas = contar("DIVERGE");
  const total = dados.pessoas.reduce((s, p) => s + ((p.ponto?.fechado ? p.ponto : p.lista?.fechada ? p.lista : p.extrato)?.extraMin ?? 0), 0);
  const credito = dados.pessoas.reduce((s, p) => s + Math.max(0, p.banco?.saldoMin ?? 0), 0);
  const aVencer = dados.pessoas.filter((p) => p.banco?.creditoMaisAntigo && prazoDoCredito(p.banco.creditoMaisAntigo.vence) !== "ok").length;
  const visiveis = dados.pessoas
    .filter((p) => !soPendentes || !["CONFERE", "SEM_HORAS"].includes(p.situacao))
    .sort((a, b) => SITUACOES[a.situacao].ordem - SITUACOES[b.situacao].ordem || a.nome.localeCompare(b.nome, "pt-BR"));

  return (
    <div className="po-resumo">
      <dl className="po-totais">
        <div><dt>Hora extra do mês</dt><dd>{fmtMin(total)}</dd></div>
        <div><dt>Com diferença</dt><dd className={diferencas > 0 ? "po-negativo" : undefined}>{diferencas}</dd></div>
        <div><dt>Crédito acumulado no banco</dt><dd>{fmtMin(credito)}</dd></div>
        <div><dt>Crédito vencido ou a vencer em {DIAS_DE_ALERTA} dias</dt><dd className={aVencer > 0 ? "po-negativo" : undefined}>{aVencer}</dd></div>
      </dl>

      {!dados.haExtratoDoMes ? (
        <Alert tone="info" title="Extrato mensal ainda não importado">
          Quando o contador mandar a folha do mês, importe o extrato: a coluna da folha passa a ser conferida.
        </Alert>
      ) : null}
      {dados.haExtratoDoMes && dados.pessoas.some((p) => p.aguardaExtrato) ? (
        <Alert tone="info" title="Falta o extrato de uma das empresas">
          {dados.pessoas.filter((p) => p.aguardaExtrato).map((p) => p.nome).join(", ")}.
        </Alert>
      ) : null}
      {dados.semVinculo.length > 0 ? (
        <Alert tone="warning" title="No extrato com horas e sem vínculo com o cadastro">{dados.semVinculo.join(", ")}.</Alert>
      ) : null}

      <label className="po-filtro">
        <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} /> Mostrar só o que falta conferir
      </label>

      <div className="po-tabela-rolagem" role="region" aria-label="Controle de horas extras por pessoa" tabIndex={0}>
        <table className="po-tabela po-tabela--extras">
          <caption className="po-sr">Horas extras do mês por pessoa e por origem</caption>
          <thead>
            <tr>
              <th scope="col">Pessoa</th>
              <th scope="col">Situação</th>
              <th scope="col" className="po-num">Ponto (a pagar)</th>
              <th scope="col" className="po-num">Lista de pagamento</th>
              <th scope="col" className="po-num">Extrato da folha</th>
              <th scope="col" className="po-num">Banco de horas</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((p) => (
              <tr key={p.employeeId}>
                <th scope="row">{p.nome}{p.clt ? null : <span className="po-sub">sem registro: paga pela lista</span>}</th>
                <td className="po-situacao">
                  <StatusBadge tone={SITUACOES[p.situacao].tom}>{SITUACOES[p.situacao].rotulo}</StatusBadge>
                  {p.motivos.map((m) => <span key={m} className="po-sub po-sub--aviso">{m}</span>)}
                </td>
                <td className="po-num"><Horas h={p.ponto} pendente={p.ponto && !p.ponto.fechado ? "ponto aberto" : undefined} /></td>
                <td className="po-num"><Horas h={p.lista} pendente={p.lista && !p.lista.fechada ? "gorjeta aberta" : undefined} /></td>
                <td className="po-num"><Horas h={p.extrato} pendente={p.aguardaExtrato ? "não importado" : undefined} /></td>
                <td className="po-num"><Banco banco={p.banco} /></td>
              </tr>
            ))}
            {visiveis.length === 0 ? <tr><td colSpan={6} className="po-vazio">Nada pendente neste mês.</td></tr> : null}
          </tbody>
        </table>
      </div>

      <details className="po-legenda">
        <summary>Como esta tela confere</summary>
        <p className="po-ajuda">
          Hora extra paga não passa para o mês seguinte: o que sobra depois de quitar a dívida do banco vai para o pagamento e sai do saldo.
          O Ponto fechado é o esperado; a lista de pagamento (apuração da gorjeta fechada) e, para quem é CLT, o extrato mensal da folha precisam ter as mesmas horas.
          O extrato mostra o que a folha lançou, não a transferência no banco.
        </p>
        <p className="po-ajuda">
          Banco de horas: o crédito (em geral feriado trabalhado) não é pago por aqui. O prazo mostrado é de 6 meses, contados do mês em que o crédito nasceu, usando primeiro o mais antigo. Confirme o prazo do acordo com o contador.
        </p>
      </details>
    </div>
  );
}
