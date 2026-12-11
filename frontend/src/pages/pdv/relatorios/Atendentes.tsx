// Tela de Atendentes (desenho aprovado em docs/design/shine-pdv/relatorios): sem classificação, em ordem alfabética.
import { type ReactNode, useState } from "react";

import { atendentesDoPeriodo, type AtendenteDoPdv, type AtendentesDoPdv, type FiltroDeVendas } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Botao } from "../../../ui";
import { Cartao, dinheiro, Linha, plural } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { dataEHora, Escondidos, Filtros, jaPassou, limpo } from "./Filtros";
import { useRelatorio } from "./useRelatorio";

const porCento = (v: number) => `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const duracao = (minutos: number) => (minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, "0")} min`);
const contado = (q: { quantos: number; valor: string | null }) => (q.quantos === 0 ? "0" : `${q.quantos} · ${dinheiro(q.valor)}`);

function Taxa({ rotulo, medida, base, normal, singular, varios }: {
  rotulo: string; medida: AtendenteDoPdv["cancelado"]; base: string; normal: number | null; singular: string; varios: string;
}) {
  const quanto = medida.quantos ? `${reais(medida.valor)} em ${plural(medida.quantos, singular, varios)}` : "nada no período";
  return (
    <div className="sh-painel__linha">
      <span>
        {rotulo}{medida.fora && <em className="sh-painel__selo">2× o normal ou mais</em>}
        <small className="sh-painel__normal">{quanto}{normal !== null && ` · normal da casa: ${porCento(normal)}`}</small>
      </span>
      <strong>{medida.percentual === null ? (medida.quantos ? reais(medida.valor) : base) : porCento(medida.percentual)}</strong>
    </div>
  );
}

function Pessoa({ p, dados }: { p: AtendenteDoPdv; dados: AtendentesDoPdv }) {
  const eventos: Array<[string, number]> = [
    ["Perdas", p.perdas], ["Depois da pré-conta", p.depoisDaPreConta], ["Pagamentos estornados", p.estornos], ["Autorizou ações de outras pessoas", p.autorizou],
  ];
  return (
    <Cartao titulo={p.nome}>
      <p className="sh-painel__nota">
        {plural(p.contas, "conta no período", "contas no período")}
        {p.contas < dados.contasParaComparar && <em className="sh-painel__selo">poucas contas para comparar</em>}
      </p>
      <h3 className="sh-painel__parte">O que lançou</h3>
      <Linha rotulo="Venda" valor={dinheiro(p.venda)} />
      <Linha rotulo="Itens" valor={Number(p.itens).toLocaleString("pt-BR")} />
      <h3 className="sh-painel__parte">Mesas que abriu</h3>
      <Linha rotulo="Mesas" valor={p.mesas.mesas.toLocaleString("pt-BR")} />
      <Linha rotulo="Clientes informados" valor={p.mesas.clientes.toLocaleString("pt-BR")} />
      <Linha rotulo="Ticket médio" valor={p.mesas.mesas ? dinheiro(p.mesas.ticket) : "sem mesas"} />
      <Linha rotulo="Tempo de mesa (mediana)" valor={p.mesas.minutos === null ? "sem mesas" : duracao(p.mesas.minutos)} />
      <h3 className="sh-painel__parte">O que fez nas contas</h3>
      <Taxa rotulo="Cancelado ÷ lançado" medida={p.cancelado} base={p.contas ? "0,0%" : "sem contas fechadas"} normal={dados.normal.cancelado} singular="item" varios="itens" />
      <Taxa rotulo="Desconto ÷ venda" medida={p.descontos} base={p.contas ? "0,0%" : "sem contas fechadas"} normal={dados.normal.desconto} singular="conta" varios="contas" />
      <Linha rotulo="Cortesias" valor={contado(p.cortesias)} />
      <Linha rotulo="Taxa de serviço removida" valor={contado(p.taxaRemovida)} />
      <Linha rotulo="Itens transferidos" valor={String(p.transferidos)} />
      <Linha rotulo="Trocas de mesa" valor={String(p.trocasDeMesa)} />
      <Linha rotulo="Junções" valor={String(p.juncoes)} />
      {eventos.filter(([, n]) => n > 0).map(([rotulo, n]) => <Linha key={rotulo} rotulo={rotulo} valor={String(n)} />)}
      <Acoes p={p} />
    </Cartao>
  );
}

function Acoes({ p }: { p: AtendenteDoPdv }) {
  const [aberto, setAberto] = useState(false);
  if (!p.quantasAcoes) return <p className="sh-painel__nota">Nenhuma ação de cancelamento, desconto ou estorno no período.</p>;
  return (
    <>
      <Botao variante="secundario" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
        {aberto ? "Esconder as ações" : `Ver as ações (${p.quantasAcoes})`}
      </Botao>
      {aberto && (
        <ul className="sh-painel__serie">
          {p.acoes.map((a) => (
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
      )}
      {aberto && p.quantasAcoes > p.acoes.length && <p className="sh-painel__nota">Mostrando as {p.acoes.length} mais recentes. A lista completa está em Cancelamentos.</p>}
    </>
  );
}

export function Atendentes({ aoVoltar, abas }: { aoVoltar: () => void; abas?: ReactNode }) {
  const [filtro, setFiltro] = useState<FiltroDeVendas>({});
  const { dados, lidoAs, erro, carregar } = useRelatorio(atendentesDoPeriodo, filtro, jaPassou);
  const mudar = (novo: FiltroDeVendas) => setFiltro(limpo(novo));
  return (
    <Casca
      titulo="Atendentes" aoVoltar={aoVoltar} abas={abas} loja={dados?.loja} lidoAs={lidoAs} turnoAberto={dados?.turnoAberto}
      erro={erro} carregando={!dados} aoTentar={() => void carregar()}
    >
      <Filtros filtro={filtro} dados={dados} aoMudar={mudar} />
      {dados && (
        <>
          {dados.valoresOcultos && (
            <Escondidos dados={dados} texto="Há caixa aberto neste período. Venda, ticket, percentuais, taxa removida e estornos aparecem para quem confere caixa e, para os demais, depois que o caixa for entregue." aoVerAte={(ate) => mudar({ ...filtro, de: dados.periodo.de, ate })} />
          )}
          <Cartao titulo="Antes de comparar">
            <p className="sh-painel__nota">Em ordem alfabética, sem classificação. Compare no mesmo turno. A marca "2× o normal ou mais" só aparece com {dados.contasParaComparar} contas ou mais, e é um convite para olhar as ações, não uma acusação.</p>
            <p className="sh-painel__nota">As taxas de cancelamento e de desconto contam só os itens que a própria pessoa lançou. O valor abaixo de cada taxa é tudo o que ela cancelou ou descontou, também em itens lançados por outros.</p>
            <p className="sh-painel__nota">No aparelho compartilhado, uma ação pode sair no nome de quem se identificou antes (até 90 segundos). Confira o terminal na rastreabilidade antes de cobrar alguém.</p>
          </Cartao>
          {dados.pessoas.length === 0 && <Cartao titulo="Ninguém no período"><p className="sh-painel__nota">Não há contas nem ações com estes filtros.</p></Cartao>}
          <div className="sh-painel__duas">{dados.pessoas.map((p) => <Pessoa key={p.id} p={p} dados={dados} />)}</div>
        </>
      )}
    </Casca>
  );
}
