// Tela de Vendas (desenho aprovado em docs/design/shine-pdv/relatorios). Nada é somado aqui: os números vêm prontos.
import { type ReactNode, useState } from "react";

import { ROTULO_FORMA } from "../../../api/pdv";
import { type FiltroDeVendas, type PontoDaSerie, type VendasDoPdv, vendasDoPeriodo } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Barra, Cancelamentos, Cartao, dinheiro, Linha, parteDe, plural } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { Escondidos, Filtros, formatar, jaPassou, limpo, Segmentos } from "./Filtros";
import { useRelatorio } from "./useRelatorio";

const DIAS_DA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function Resumo({ dados }: { dados: VendasDoPdv }) {
  const { vendas, contas, clientesInformados, ticketConta, ticketCliente, porDia } = dados;
  const menos = (v: string) => (Number(v) > 0 ? `− ${reais(v)}` : reais(v));
  return (
    <div className="sh-painel__topo">
      <Cartao titulo="Faturamento líquido" classe="sh-painel__heroi">
        <p className="sh-painel__valor">{dinheiro(vendas.liquido)}</p>
        <div className="sh-painel__conta">
          <Linha rotulo="Bruto" valor={dinheiro(vendas.bruto)} />
          <Linha rotulo={`Descontos (${plural(vendas.descontos.contas, "conta", "contas")})`} valor={menos(vendas.descontos.valor)} />
          <Linha rotulo={`Cortesias (${plural(vendas.cortesias.itens, "item", "itens")})`} valor={menos(vendas.cortesias.valor)} />
          <Linha rotulo="Acréscimos" valor={Number(vendas.acrescimos.valor) > 0 ? `+ ${reais(vendas.acrescimos.valor)}` : reais(vendas.acrescimos.valor)} />
          <Linha rotulo="Líquido" valor={dinheiro(vendas.liquido)} />
          <Linha rotulo="Taxa de serviço (à parte)" valor={dinheiro(vendas.taxaServico)} />
          <Linha rotulo="Total cobrado" valor={dinheiro(vendas.total)} />
        </div>
      </Cartao>
      <div className="sh-painel__trio">
        <Cartao titulo="Contas"><p className="sh-painel__numero">{contas.toLocaleString("pt-BR")}</p><p className="sh-painel__nota">fechadas em {plural(porDia.length, "dia", "dias")}</p></Cartao>
        <Cartao titulo="Clientes">
          <p className="sh-painel__numero">{clientesInformados.pessoas.toLocaleString("pt-BR")}</p>
          <p className="sh-painel__nota">informados em {clientesInformados.contas.toLocaleString("pt-BR")} de {plural(contas, "conta", "contas")}</p>
        </Cartao>
        <Cartao titulo="Ticket médio">
          <p className="sh-painel__numero">{dinheiro(ticketConta)}</p>
          <p className="sh-painel__nota">por conta{ticketCliente !== null && ` · ${reais(ticketCliente)} por cliente`}</p>
        </Cartao>
      </div>
    </div>
  );
}

const movimento = (p: PontoDaSerie) => `${plural(p.contas, "conta", "contas")} · ${plural(p.clientes, "cliente", "clientes")}`;

/** Uma linha por dia, dia da semana ou horário. */
function Serie({ pontos }: { pontos: Array<{ rotulo: string; liquido: string | null; nota: string }> }) {
  if (pontos.length === 0) return <p className="sh-painel__nota">Nada vendido neste período.</p>;
  const maior = Math.max(...pontos.map((p) => Number(p.liquido ?? 0)));
  return (
    <ul className="sh-painel__serie">
      {pontos.map((p) => (
        <li key={p.rotulo}>
          <Barra rotulo={p.rotulo} valor={dinheiro(p.liquido)} parte={p.liquido !== null && maior > 0 ? Number(p.liquido) / maior : null} />
          <p className="sh-painel__nota">{p.nota}</p>
        </li>
      ))}
    </ul>
  );
}

function Series({ dados }: { dados: VendasDoPdv }) {
  const [porSemana, setPorSemana] = useState(false);
  const referencia = dados.turnoAberto?.dia ?? dados.hoje;
  const doDia = porSemana
    ? dados.porDiaDaSemana.map((p) => ({ rotulo: DIAS_DA_SEMANA[p.semana], liquido: p.liquido, nota: `${plural(p.dias, "dia", "dias")} · ${movimento(p)}` }))
    : [...dados.porDia].reverse().map((p) => ({
        rotulo: `${formatar(p.dia, { weekday: "short", day: "2-digit", month: "2-digit" })}${p.dia === referencia ? " · hoje" : ""}`, liquido: p.liquido, nota: movimento(p),
      }));
  return (
    <div className="sh-painel__duas">
      <Cartao titulo="Por dia">
        <Segmentos nome="Agrupar os dias" opcoes={[{ valor: false, rotulo: "Cada dia" }, { valor: true, rotulo: "Dia da semana" }]} atual={porSemana} aoEscolher={(v) => setPorSemana(v === true)} />
        <Serie pontos={doDia} />
      </Cartao>
      <Cartao titulo="Por horário">
        <p className="sh-painel__nota">Soma do período, pela hora em que a conta fechou</p>
        <Serie pontos={dados.porHora.map((p) => ({ rotulo: `${p.hora}h às ${(p.hora + 1) % 24}h`, liquido: p.liquido, nota: movimento(p) }))} />
      </Cartao>
    </div>
  );
}

function Formas({ dados }: { dados: VendasDoPdv }) {
  const { formas, valoresOcultos } = dados;
  return (
    <Cartao titulo="Formas de pagamento">
      <p className="sh-painel__nota">{valoresOcultos ? "Aparecem depois que o caixa for entregue." : "Inclui a taxa de serviço e fecha com o total cobrado"}</p>
      {!valoresOcultos && formas.length === 0 && <p className="sh-painel__nota">Nenhum pagamento neste período.</p>}
      {formas.map((f) => <Barra key={f.forma} rotulo={ROTULO_FORMA[f.forma]} valor={reais(f.valor)} parte={parteDe(f.valor, formas.map((x) => x.valor))} />)}
    </Cartao>
  );
}

export function Vendas({ aoVoltar, abas, inicial = {} }: { aoVoltar: () => void; abas?: ReactNode; inicial?: FiltroDeVendas }) {
  const [filtro, setFiltro] = useState<FiltroDeVendas>(inicial);
  const { dados, lidoAs, erro, carregar } = useRelatorio(vendasDoPeriodo, filtro, jaPassou);
  const mudar = (novo: FiltroDeVendas) => setFiltro(limpo(novo));
  return (
    <Casca
      titulo="Vendas" aoVoltar={aoVoltar} abas={abas} loja={dados?.loja} lidoAs={lidoAs} turnoAberto={dados?.turnoAberto}
      erro={erro} carregando={!dados} aoTentar={() => void carregar()}
    >
      <Filtros filtro={filtro} dados={dados} aoMudar={mudar} />
      {dados && (
        <>
          {dados.valoresOcultos && <Escondidos dados={dados} texto="Há caixa aberto neste período. Quem confere caixa já vê; os demais, depois que o caixa for entregue." aoVerAte={(ate) => mudar({ ...filtro, de: dados.periodo.de, ate })} />}
          <Resumo dados={dados} />
          <Cancelamentos cancelamentos={dados.cancelamentos} />
          <Series dados={dados} />
          <Formas dados={dados} />
        </>
      )}
    </Casca>
  );
}
