// Tela de Cancelamentos e descontos (desenho aprovado em docs/design/shine-pdv/relatorios): quem fez, quem autorizou e por quê.
import { type ReactNode, useState } from "react";

import { cancelamentosDoPeriodo, type CancelamentosDoPdv, type FiltroDeCancelamentos, type TipoDeAcao } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Botao } from "../../../ui";
import { Cartao, dinheiro, plural } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { dataEHora, Filtros, jaPassou, limpo } from "./Filtros";
import { useRelatorio } from "./useRelatorio";

const POR_PAGINA = 50;

function Quadros({ dados, atual, aoEscolher }: { dados: CancelamentosDoPdv; atual?: TipoDeAcao; aoEscolher: (a: TipoDeAcao | undefined) => void }) {
  const q = dados.quadros;
  const quadros: Array<{ acao?: TipoDeAcao; nome: string; valor: string; nota: string }> = [
    { nome: "Tudo", valor: q.acoes.toLocaleString("pt-BR"), nota: q.acoes === 1 ? "ação" : "ações" },
    { acao: "ANTES", nome: "Antes da produção", valor: reais(q.antes.valor), nota: plural(q.antes.itens, "item", "itens") },
    { acao: "PERDA", nome: "Perda", valor: reais(q.perda.valor), nota: plural(q.perda.itens, "item", "itens") },
    { acao: "CONTA", nome: "Conta cancelada", valor: reais(q.conta.valor), nota: `${plural(q.conta.pagas, "conta paga", "contas pagas")} · ${q.conta.semPagar} sem pagar` },
    { acao: "DESCONTO", nome: "Descontos", valor: reais(q.desconto.valor), nota: plural(q.desconto.contas, "conta", "contas") },
    { acao: "CORTESIA", nome: "Cortesias", valor: reais(q.cortesia.valor), nota: plural(q.cortesia.itens, "item", "itens") },
    { acao: "TAXA", nome: "Taxa removida", valor: dinheiro(q.taxa.valor), nota: plural(q.taxa.contas, "conta", "contas") },
    { acao: "ESTORNO", nome: "Estornos", valor: dinheiro(q.estorno.valor), nota: plural(q.estorno.pagamentos, "pagamento", "pagamentos") },
  ];
  return (
    <div className="sh-painel__quadros" role="group" aria-label="Mostrar só">
      {quadros.map((c) => (
        <button key={c.nome} type="button" aria-pressed={atual === c.acao} onClick={() => aoEscolher(c.acao)}>
          <span>{c.nome}</span><b>{c.valor}</b><small>{c.nota}</small>
        </button>
      ))}
    </div>
  );
}

export function Cancelamentos({ aoVoltar, abas }: { aoVoltar: () => void; abas?: ReactNode }) {
  const [filtro, setFiltro] = useState<FiltroDeCancelamentos>({});
  const { dados, lidoAs, erro, carregar } = useRelatorio(cancelamentosDoPeriodo, filtro, jaPassou);
  const mudar = (novo: FiltroDeCancelamentos) => setFiltro(limpo(novo));
  return (
    <Casca
      titulo="Cancelamentos" aoVoltar={aoVoltar} abas={abas} loja={dados?.loja} lidoAs={lidoAs} turnoAberto={dados?.turnoAberto}
      erro={erro} carregando={!dados} aoTentar={() => void carregar()}
    >
      <Filtros filtro={filtro} dados={dados} aoMudar={(f) => mudar({ ...f, limite: undefined })} />
      {dados && (
        <>
          <Quadros dados={dados} atual={filtro.acao} aoEscolher={(acao) => mudar({ ...filtro, acao, limite: undefined })} />
          <Cartao titulo="Ação por ação">
            <p className="sh-painel__nota">Da mais recente para a mais antiga. Toque num quadro acima para ver só aquele tipo.</p>
            {dados.acoes.length === 0 && <p className="sh-painel__nota">Nenhuma ação deste tipo no período.</p>}
            <ul className="sh-painel__serie">
              {dados.acoes.map((a) => (
                <li key={a.id}>
                  <div className="sh-painel__linha">
                    <span>{dataEHora(a.em)} · {a.conta} · {a.titulo}{a.depoisDaPreConta && <em className="sh-painel__selo">depois da pré-conta</em>}</span>
                    <strong>{dinheiro(a.valor)}</strong>
                  </div>
                  <p className="sh-painel__nota">{a.verbo} {a.quem}{a.autorizou && ` · autorizou ${a.autorizou}`}</p>
                  <p className="sh-painel__nota">Motivo: {a.motivo}</p>
                </li>
              ))}
            </ul>
            {dados.quantas > dados.acoes.length && <Botao variante="secundario" onClick={() => mudar({ ...filtro, limite: dados.acoes.length + POR_PAGINA })}>Mostrar mais ({dados.quantas - dados.acoes.length})</Botao>}
          </Cartao>
        </>
      )}
    </Casca>
  );
}
