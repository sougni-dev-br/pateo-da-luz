// Tela de Vendas (desenho aprovado em docs/design/shine-pdv/relatorios). Nada é somado aqui: os números vêm prontos.
import { Calendar, ListFilter } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { ROTULO_FORMA } from "../../../api/pdv";
import { type FiltroDeVendas, type PontoDaSerie, type TipoDeConta, type VendasDoPdv, vendasDoPeriodo } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Aviso, Botao } from "../../../ui";
import { Barra, Cancelamentos, Cartao, dinheiro, Linha, parteDe, plural } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { useRelatorio } from "./useRelatorio";

const TURNOS = [{ valor: undefined, rotulo: "Os dois turnos" }, { valor: 1, rotulo: "1º turno" }, { valor: 2, rotulo: "2º turno" }] as const;
const TIPOS: Array<{ valor?: TipoDeConta; rotulo: string }> = [{ rotulo: "Todas" }, { valor: "MESA", rotulo: "Mesa" }, { valor: "COMANDA", rotulo: "Comanda" }, { valor: "BALCAO", rotulo: "Balcão" }];
const DIAS_DA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

const meioDia = (dia: string) => new Date(`${dia}T12:00:00Z`);
const somarDias = (dia: string, dias: number) => new Date(meioDia(dia).getTime() + dias * 86_400_000).toISOString().slice(0, 10);
const formatar = (dia: string, opcoes: Intl.DateTimeFormatOptions) => meioDia(dia).toLocaleDateString("pt-BR", { timeZone: "UTC", ...opcoes });
const curto = (dia: string) => formatar(dia, { day: "2-digit", month: "2-digit" });

/** Os atalhos contam a partir do dia do movimento: depois da meia-noite ele ainda é o do turno aberto. */
function atalhos(ref: string) {
  const ontem = somarDias(ref, -1);
  return [
    { rotulo: "Hoje", de: ref, ate: ref },
    { rotulo: "Ontem", de: ontem, ate: ontem },
    { rotulo: "7 dias", de: somarDias(ref, -6), ate: ref },
    { rotulo: "Este mês", de: `${ref.slice(0, 8)}01`, ate: ref },
  ];
}

function Segmentos<V>({ nome, opcoes, atual, aoEscolher }: { nome: string; opcoes: ReadonlyArray<{ valor?: V; rotulo: string }>; atual: V | undefined; aoEscolher: (v: V | undefined) => void }) {
  return (
    <div className="sh-painel__turnos" role="group" aria-label={nome}>
      {opcoes.map((o) => <button key={o.rotulo} type="button" aria-pressed={atual === o.valor} onClick={() => aoEscolher(o.valor)}>{o.rotulo}</button>)}
    </div>
  );
}

function Filtros({ filtro, dados, aoMudar }: { filtro: FiltroDeVendas; dados: VendasDoPdv | null; aoMudar: (f: FiltroDeVendas) => void }) {
  const [datas, setDatas] = useState(false);
  const [mais, setMais] = useState(false);
  // A última resposta continua valendo enquanto relê ou se o servidor recusar o período: os atalhos não somem.
  const ultimo = useRef<VendasDoPdv | null>(null);
  if (dados) ultimo.current = dados;
  const hoje = ultimo.current?.hoje;
  const referencia = ultimo.current ? ultimo.current.turnoAberto?.dia ?? ultimo.current.hoje : null;
  // Enquanto relê, o período escolhido continua na tela.
  const de = filtro.de ?? dados?.periodo.de ?? "";
  const ate = filtro.ate ?? dados?.periodo.ate ?? "";
  const periodo = (novoDe: string, novoAte: string) => aoMudar({ ...filtro, de: novoDe, ate: novoAte });
  // Digitando o ano, o campo passa por 0002, 0020, 0202: só vale quando o ano estiver inteiro.
  const inteira = (dia: string) => dia >= "2000-01-01";
  const turno = TURNOS.find((t) => t.valor === filtro.turno)!.rotulo.toLowerCase();
  const tipo = filtro.tipo ? TIPOS.find((t) => t.valor === filtro.tipo)!.rotulo.toLowerCase() : "todas as contas";
  return (
    <div className="sh-painel__filtros">
      {referencia && (
        <div className="sh-painel__turnos" role="group" aria-label="Período">
          {atalhos(referencia).map((a) => <button key={a.rotulo} type="button" aria-pressed={de === a.de && ate === a.ate} onClick={() => periodo(a.de, a.ate)}>{a.rotulo}</button>)}
        </div>
      )}
      <button type="button" className="sh-painel__botao" aria-expanded={datas} onClick={() => setDatas(!datas)}>
        <Calendar size={20} aria-hidden />{de ? (de === ate ? curto(de) : `${curto(de)} a ${curto(ate)}`) : "Período"}
      </button>
      {datas && (
        <div className="sh-painel__datas">
          <label>De<input type="date" defaultValue={de} key={de} max={hoje} onChange={(e) => inteira(e.target.value) && periodo(e.target.value, e.target.value > ate ? e.target.value : ate)} /></label>
          <label>Até<input type="date" defaultValue={ate} key={ate} max={hoje} onChange={(e) => inteira(e.target.value) && periodo(e.target.value < de ? e.target.value : de, e.target.value)} /></label>
        </div>
      )}
      <button type="button" className="sh-painel__botao sh-painel__mais" aria-expanded={mais} onClick={() => setMais(!mais)}>
        <ListFilter size={20} aria-hidden />Filtros: {turno}, {tipo}
      </button>
      <div className={`sh-painel__extras${mais ? " sh-painel__extras--abertos" : ""}`}>
        <Segmentos nome="Turno" opcoes={TURNOS} atual={filtro.turno} aoEscolher={(v) => aoMudar({ ...filtro, turno: v })} />
        <Segmentos nome="Tipo de conta" opcoes={TIPOS} atual={filtro.tipo} aoEscolher={(v) => aoMudar({ ...filtro, tipo: v })} />
      </div>
    </div>
  );
}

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

/** Período que terminou antes do dia do movimento não muda mais com a venda de agora. */
const jaPassou = (d: VendasDoPdv) => d.periodo.ate < (d.turnoAberto?.dia ?? d.hoje);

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

function Escondidos({ dados, aoVerAte }: { dados: VendasDoPdv; aoVerAte: (dia: string) => void }) {
  const vespera = dados.caixaAbertoDesde && somarDias(dados.caixaAbertoDesde, -1);
  return (
    <Aviso tom="neutro" titulo="Valores de venda escondidos">
      Há caixa aberto neste período. Quem confere caixa já vê; os demais, depois que o caixa for entregue.
      {vespera && vespera >= dados.periodo.de && <Botao variante="secundario" onClick={() => aoVerAte(vespera)}>Ver até {curto(vespera)}</Botao>}
    </Aviso>
  );
}

export function Vendas({ aoVoltar, abas, inicial = {} }: { aoVoltar: () => void; abas?: ReactNode; inicial?: FiltroDeVendas }) {
  const [filtro, setFiltro] = useState<FiltroDeVendas>(inicial);
  const { dados, lidoAs, erro, carregar } = useRelatorio(vendasDoPeriodo, filtro, jaPassou);
  const mudar = (novo: FiltroDeVendas) => setFiltro(Object.fromEntries(Object.entries(novo).filter(([, v]) => v !== undefined)));
  return (
    <Casca
      titulo="Vendas" aoVoltar={aoVoltar} abas={abas} loja={dados?.loja} lidoAs={lidoAs} turnoAberto={dados?.turnoAberto}
      erro={erro} carregando={!dados} aoTentar={() => void carregar()}
    >
      <Filtros filtro={filtro} dados={dados} aoMudar={mudar} />
      {dados && (
        <>
          {dados.valoresOcultos && <Escondidos dados={dados} aoVerAte={(ate) => mudar({ ...filtro, de: dados.periodo.de, ate })} />}
          <Resumo dados={dados} />
          <Cancelamentos cancelamentos={dados.cancelamentos} />
          <Series dados={dados} />
          <Formas dados={dados} />
        </>
      )}
    </Casca>
  );
}
