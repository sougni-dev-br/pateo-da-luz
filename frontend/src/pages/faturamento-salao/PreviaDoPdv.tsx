import { useEffect, useState } from "react";
import { getPreviaDoPdv, type DiaDaPreviaDoPdv, type PreviaDoPdv as Previa, type StatusDaPrevia } from "../../api/client";
import { Alert, Card, Money, PanelEyebrow, StatusBadge, type StatusTone } from "../../design-system";
import { formatDate } from "../../utils/format";
import { resumoDaPrevia, ROTULO_DA_SITUACAO } from "./previaPdv";

const TOM: Record<StatusDaPrevia, StatusTone> = { PRONTO: "success", ATENCAO: "warning", IMPEDIDO: "danger" };

function Valor({ rotulo, valor, detalhe }: { rotulo: string; valor: string | null; detalhe?: string }) {
  return (
    <div className="fatsalao-previa-valor">
      <dt>{rotulo}</dt>
      <dd>
        <Money value={valor} />
        {detalhe && <span className="fatsalao-celula-sub">{detalhe}</span>}
      </dd>
    </div>
  );
}

const contas = (n: number) => (n === 1 ? "1 conta" : `${n} contas`);

function Dia({ dia }: { dia: DiaDaPreviaDoPdv }) {
  return (
    <li className="fatsalao-previa-dia">
      <div className="fatsalao-previa-topo">
        <strong>{formatDate(dia.data)}</strong>
        <StatusBadge tone={TOM[dia.status]}>{ROTULO_DA_SITUACAO[dia.status]}</StatusBadge>
      </div>
      <dl className="fatsalao-previa-valores">
        <Valor rotulo="PDV levaria" valor={dia.proposta?.grossAmount ?? null} detalhe={dia.proposta ? contas(dia.proposta.tickets) : undefined} />
        <Valor rotulo="Taxa de serviço" valor={dia.proposta?.serviceAmount ?? null} />
        <Valor rotulo="Agile no ERP" valor={dia.agile?.grossAmount ?? null} />
        <Valor rotulo="Salão ficaria" valor={dia.salaoDepois?.grossAmount ?? null} />
      </dl>
      <p className="fatsalao-nota">
        {dia.turnos.map((t, i) => (
          <span key={t.numero}>
            {i > 0 && " · "}
            {t.numero}º turno: {t.conferido ? <Money value={t.total} /> : "sem conferência"}
          </span>
        ))}
      </p>
      {dia.achados.length > 0 && (
        <ul className="fatsalao-conciliacao">
          {dia.achados.map((a, i) => (
            <li key={`${a.codigo}-${i}`}>
              {a.mensagem}
              {a.valor && <> Valor: <Money value={a.valor} /></>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * O que a venda do Shine PDV levaria para o faturamento do Salão, ao lado do que o ERP já tem.
 * Só leitura: nada é gravado. Sem turno do PDV no período, não aparece.
 * Carrega à parte para não segurar a tela; falha é dita, para não parecer que não houve venda.
 */
export function PreviaDoPdv({ inicio, fim, tentativa }: { inicio: string; fim: string; tentativa: number }) {
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setPrevia(null);
    setErro(null);
    getPreviaDoPdv(inicio, fim, controller.signal)
      .then((resposta) => {
        if (!controller.signal.aborted) setPrevia(resposta);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setErro(e instanceof Error ? e.message : "Tente atualizar a tela.");
      });
    return () => controller.abort();
  }, [inicio, fim, tentativa]);

  if (erro) return <Alert tone="warning">A prévia do Shine PDV não carregou. {erro}</Alert>;
  const resumo = resumoDaPrevia(previa);
  if (!previa || !resumo) return null;
  return (
    <Card>
      <PanelEyebrow>Shine PDV · prévia, nada é gravado</PanelEyebrow>
      <h2 className="fatsalao-card-titulo">{resumo.titulo}</h2>
      <p className="fatsalao-nota">{resumo.inicio}</p>
      <ul className="fatsalao-previa">
        {previa.dias.map((dia) => <Dia key={dia.data} dia={dia} />)}
      </ul>
    </Card>
  );
}
