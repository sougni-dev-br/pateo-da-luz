import type { PendenciasFiscais as Dados } from "../../api/pdv";
import { Alert, Button } from "../../design-system";

const MOTIVO_DA_LACUNA: Record<Dados["lacunas"][number]["motivo"], string> = {
  DENEGADA: "uso denegado pela SEFAZ",
  RESERVADO_NAO_USADO: "número reservado e não usado",
  FALHA_ANTES_DO_ENVIO: "falha antes do envio",
  ABANDONADA_COM_MOTIVO: "abandonado com motivo",
};

const diaBr = (dia: string) => dia.split("-").reverse().join("/");
const dataHoraBr = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const numeroDaNota = (l: { serie: number; numero: number; homologacao: boolean }) =>
  `nº ${l.numero} · série ${l.serie}${l.homologacao ? " (homologação)" : ""}`;

/**
 * O que o dia escolhido não mostra: contas de outros dias esperando nota (com atalho para o dia) e as
 * lacunas na numeração. Sem nada pendente, não ocupa a tela.
 */
export function PendenciasFiscais({ dados, diaAberto, aoAbrirDia, aoCancelarSubstituicao, ocupado = false }: {
  dados: Dados; diaAberto: string; aoAbrirDia: (dia: string) => void;
  /** Com o fiscal (aprovar): oferece o cancelamento por substituição de cada original duplicada. */
  aoCancelarSubstituicao?: (s: Dados["substituicoes"][number]) => void; ocupado?: boolean;
}) {
  const outrosDias = dados.pendentes.filter((p) => p.dia !== diaAberto);
  const temLacuna = dados.lacunas.length > 0 || dados.semExplicacao.length > 0;
  const recusadas = dados.contingencias.filter((c) => c.recusa);
  // Em contingência de outro dia (as do dia aberto já estão na lista de cupons, com o prazo).
  const aTransmitir = dados.contingencias.filter((c) => !c.recusa && c.dia !== diaAberto);
  const temContingencia = recusadas.length > 0 || aTransmitir.length > 0 || dados.substituicoes.length > 0;
  if (outrosDias.length === 0 && !temLacuna && !temContingencia) return null;
  return (
    <section className="pdv-pendencias" aria-label="Pendências fiscais">
      {outrosDias.length > 0 && (
        <Alert tone="warning">
          <span>Há contas esperando a nota em outros dias:</span>
          <span className="pdv-pendencias-dias">
            {outrosDias.map((p) => (
              <Button key={p.dia} size="sm" variant="secondary" onClick={() => aoAbrirDia(p.dia)}>
                {diaBr(p.dia)} ({p.quantidade})
              </Button>
            ))}
          </span>
        </Alert>
      )}
      {dados.substituicoes.length > 0 && (
        <Alert tone="error">
          <span>
            Venda com duas notas autorizadas (a original passou sem a resposta chegar): a original precisa ser cancelada por substituição.
            {aoCancelarSubstituicao ? " A nota que vale é a da contingência; a conta e os pagamentos não mudam." : " Quem tem o fiscal (aprovar) faz isso aqui; senão, o contador."}
          </span>
          <ul>
            {dados.substituicoes.map((s) => (
              <li key={`${s.homologacao}-${s.serie}-${s.numero}`}>
                {numeroDaNota(s)}{s.numeroDaContingencia !== null && `, substituída pela nº ${s.numeroDaContingencia}`}
                {s.cancelarAte && ` · cancelar até ${dataHoraBr(s.cancelarAte)}`}
                {aoCancelarSubstituicao && (
                  <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => aoCancelarSubstituicao(s)}>
                    Cancelar a nº {s.numero} por substituição
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {recusadas.length > 0 && (
        <Alert tone="error">
          <span>Notas em contingência recusadas pela SEFAZ (a venda está sem nota válida; já estão nas ocorrências do contador):</span>
          <ul>
            {recusadas.map((c) => (
              <li key={c.id}>{numeroDaNota(c)} de {diaBr(c.dia)}: {c.recusa}</li>
            ))}
          </ul>
        </Alert>
      )}
      {aTransmitir.length > 0 && (
        <Alert tone="warning">
          <span>Notas em contingência de outros dias ainda sem autorização (o PDV transmite sozinho quando a SEFAZ responde):</span>
          <span className="pdv-pendencias-dias">
            {aTransmitir.map((c) => (
              <Button key={c.id} size="sm" variant="secondary" onClick={() => aoAbrirDia(c.dia)}>
                nº {c.numero} · {diaBr(c.dia)}{c.transmitirAte && ` · até ${dataHoraBr(c.transmitirAte)}`}
              </Button>
            ))}
          </span>
        </Alert>
      )}
      {dados.semExplicacao.length > 0 && (
        <Alert tone="error">
          Números sem nota e sem motivo registrado: {dados.semExplicacao.map(numeroDaNota).join("; ")}. Fale com o suporte antes de avisar o contador.
        </Alert>
      )}
      {dados.lacunas.length > 0 && (
        <details className="pdv-pendencias-lacunas">
          <summary>
            {dados.lacunas.length === 1 ? "1 lacuna na numeração" : `${dados.lacunas.length} lacunas na numeração`} (para conferir com o contador)
          </summary>
          <ul>
            {dados.lacunas.map((l) => (
              <li key={`${l.homologacao}-${l.serie}-${l.numero}`}>
                {numeroDaNota(l)}: {MOTIVO_DA_LACUNA[l.motivo]}{l.observacao && <small> · {l.observacao}</small>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {dados.limiteAtingido && <Alert tone="info">A lista passou de 200 números: aqui aparecem só os primeiros.</Alert>}
    </section>
  );
}
