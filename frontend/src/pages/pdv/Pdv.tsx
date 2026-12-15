import { ClipboardList, FileText, House, LogOut, Menu, MonitorSmartphone, Settings } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { pdv, type AbrirTurno, type EstadoPdv } from "../../api/pdv";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { centavos, emTexto, reais } from "../../lib/dinheiro";
import { Lancamento } from "./Lancamento";
import { MapaDeMesas } from "./MapaDeMesas";
import { TecladoNumerico, teclarNoTexto } from "./TecladoNumerico";
import { MinhaSenhaDoPdv } from "./MinhaSenhaDoPdv";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "./PinDeSupervisor";
import "./pdv.css";
import { tentar, useAcao } from "./useAcao";
import { AvisoDoEu } from "./AvisoDoEu";
import { useEuNoPdv } from "./useEuNoPdv";
import { useTelaCheia } from "./useTelaCheia";
import { Aviso, Botao, Campo, Seletor } from "../../ui";
import "./entrada.css";

/** Caminho de volta à tela inicial nas telas de carregamento, abertura do turno e escolha do terminal. */
const VOLTAR_AO_INICIO = <Link className="pdv-link pdv-link-discreto" to="/pdv"><House size={16} aria-hidden /> Início do PDV</Link>;

/** Venda (/pdv/vender): turno do caixa → terminal → mapa de mesas → conta. */
export function Pdv() {
  const quem = useEuNoPdv();
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const { erro, rodar } = useAcao();
  const [parametros, setParametros] = useSearchParams();
  const contaAberta = parametros.get("conta");

  const recarregar = useCallback(() => rodar(async () => setEstado(await pdv.estado())), [rodar]);
  useEffect(() => { void recarregar(); }, [recarregar]);

  const abrirConta = (pedidoId: string | null) => {
    const proximos = new URLSearchParams(parametros);
    if (pedidoId) proximos.set("conta", pedidoId);
    else proximos.delete("conta");
    setParametros(proximos);
  };

  if (quem.erro) return <div className="pdv"><AvisoDoEu erro={quem.erro} aoTentarDeNovo={() => void quem.recarregar()} /></div>;
  // Sem saber quem é a pessoa no PDV, nenhum botão aparece (nem o aviso de "sem permissão").
  if (!estado || quem.carregando) {
    return (
      <div className="pdv">
        {VOLTAR_AO_INICIO}
        {erro ? <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void recarregar()}>Tentar de novo</Button></Alert> : <p className="pdv-muted">Carregando o PDV…</p>}
      </div>
    );
  }

  const pode = {
    turno: quem.pode("pdv-turno", "create"),
    verTurno: quem.pode("pdv-turno", "view"),
    cadastros: quem.pode("pdv-cadastros", "view"),
    fiscal: quem.pode("pdv-fiscal", "view"),
    vender: quem.pode("pdv", "create"),
  };

  if (!estado.turno) return <>{VOLTAR_AO_INICIO}<AberturaDoTurno estado={estado} podeAbrir={pode.turno} aoAbrir={recarregar} /></>;
  if (!estado.sessao) return <>{VOLTAR_AO_INICIO}<EscolhaDoTerminal estado={estado} podeCadastrar={pode.cadastros} podeVender={pode.vender} aoEntrar={recarregar} /></>;

  return (
    <TelaDeVenda estado={estado} pode={pode} erro={erro}
      aoSair={() => void rodar(async () => { await pdv.encerrarSessao(estado.sessao!.id); await recarregar(); })}>
      {contaAberta
        ? <Lancamento pedidoId={contaAberta} configuracao={estado.configuracao} aoVoltar={() => abrirConta(null)} aoTrocarDeConta={abrirConta} />
        : <MapaDeMesas sessaoId={estado.sessao.id} podeVender={pode.vender} aoAbrirConta={abrirConta} />}
    </TelaDeVenda>
  );
}

type Atalhos = { verTurno: boolean; cadastros: boolean; fiscal: boolean };

/**
 * Venda em tela cheia: só a faixa fina (turno, terminal e o menu ☰) e o que se está fazendo (teclado da mesa ou a
 * conta). Os atalhos do PDV ficam no menu, fora do caminho de quem lança.
 */
function TelaDeVenda({ estado, pode, erro, aoSair, children }: { estado: EstadoPdv; pode: Atalhos; erro: string | null; aoSair: () => void; children: ReactNode }) {
  const ref = useTelaCheia<HTMLDivElement>();
  const menu = useRef<HTMLDetailsElement>(null);
  // O menu fecha ao tocar fora dele ou com Esc, como qualquer menu.
  useEffect(() => {
    const fechar = (e: Event) => {
      const aberto = menu.current;
      if (!aberto?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        aberto.open = false;
        aberto.querySelector("summary")?.focus();
      } else if (!aberto.contains(e.target as Node)) aberto.open = false;
    };
    document.addEventListener("pointerdown", fechar);
    document.addEventListener("keydown", fechar);
    return () => { document.removeEventListener("pointerdown", fechar); document.removeEventListener("keydown", fechar); };
  }, []);
  return (
    <div ref={ref} className="pdv pdv-venda">
      <header className="pdv-venda-faixa">
        <div className="pdv-barra-info">
          <strong>{estado.turno!.numero}º turno</strong>
          <span>{estado.sessao!.terminal.nome}</span>
        </div>
        <details className="pdv-menu" ref={menu}>
          <summary aria-label="Menu do PDV"><Menu size={20} aria-hidden /> Menu</summary>
          <nav aria-label="Atalhos do PDV">
            <Link className="pdv-link" to="/pdv"><House size={16} aria-hidden /> Início do PDV</Link>
            {pode.verTurno && <Link className="pdv-link" to="/pdv/turno"><ClipboardList size={16} aria-hidden /> Turno do caixa</Link>}
            {pode.cadastros && <Link className="pdv-link" to="/pdv/cadastros"><Settings size={16} aria-hidden /> Cadastros</Link>}
            {pode.fiscal && <Link className="pdv-link" to="/pdv/fiscal"><FileText size={16} aria-hidden /> Fiscal</Link>}
            <button type="button" className="pdv-link" onClick={aoSair}><LogOut size={16} aria-hidden /> Sair do terminal</button>
          </nav>
        </details>
      </header>
      {erro && <Alert tone="error">{erro}</Alert>}
      {children}
    </div>
  );
}

/** Também na gestão do aparelho (`noAparelho`): lá não há as páginas do ERP, então os atalhos viram texto. */
export function AberturaDoTurno({ estado, podeAbrir, aoAbrir, noAparelho = false, pelaAtendente = false }: {
  estado: EstadoPdv; podeAbrir: boolean; aoAbrir: () => void; noAparelho?: boolean;
  /** A loja deixou o atendente abrir: a abertura vai pela rota que confere a regra da loja (e marca o turno provisório, se for o caso). */
  pelaAtendente?: boolean;
}) {
  const [numero, setNumero] = useState<1 | 2>(new Date().getHours() < 16 ? 1 : 2);
  const [fundos, setFundos] = useState<Record<string, string>>({});
  const [liberando, setLiberando] = useState<PedidoDeAutorizacao | null>(null);
  const [pontoAtivo, setPontoAtivo] = useState<string | null>(null);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const abrirNoServidor = pelaAtendente ? pdv.abrirTurnoPeloAtendente : pdv.abrirTurno;
  const fixo = estado.modoCaixa === "FIXO";
  const pendentes = estado.turnosEmConferencia.filter((t) => t.dataOperacional < estado.hoje);

  if (!podeAbrir) {
    return (
      <div className="sh sh-abertura">
        <Aviso tom="aviso" titulo="O caixa ainda não foi aberto">Peça a quem abre o turno do caixa no PDV para abrir o turno antes de começar a vender.</Aviso>
      </div>
    );
  }

  /** Fundos de cada ponto, ou a mensagem do que falta. */
  function fundosInformados(): AbrirTurno["fundos"] | string {
    if (!fixo) return undefined;
    const lista = [];
    for (const ponto of estado.pontosCaixa) {
      const c = centavos(fundos[ponto.id] || "0");
      if (Number.isNaN(c) || c < 0) return `Informe o fundo de troco de ${ponto.nome} em reais, por exemplo 200,00.`;
      lista.push({ pontoCaixaId: ponto.id, fundoTroco: emTexto(c) });
    }
    return lista;
  }

  async function abrir(e?: FormEvent) {
    e?.preventDefault();
    const f = fundosInformados();
    if (typeof f === "string") return setErro(f);
    const ok = await rodar(() => abrirNoServidor({ numero, fundos: f }));
    if (ok) aoAbrir();
  }

  // O teclado da tela preenche o fundo do ponto em foco (o primeiro, se nenhum foi tocado).
  const ponto = pontoAtivo ?? estado.pontosCaixa[0]?.id ?? null;
  const teclarNoFundo = (mudar: (atual: string) => string) => {
    if (ponto) setFundos((atual) => ({ ...atual, [ponto]: mudar(atual[ponto] ?? "") }));
  };

  function pedirLiberacao() {
    const f = fundosInformados();
    if (typeof f === "string") return setErro(f);
    setLiberando({
      titulo: "Liberar o dia com turno por conferir",
      resumo: `Abrir o ${numero}º turno com ${pendentes.map((t) => `o ${t.numero}º turno de ${t.dataOperacional.split("-").reverse().join("/")}`).join(" e ")} ainda por conferir. Fica registrado com o seu nome e o motivo.`,
      pedeMotivo: true,
      executar: (autorizacao, motivo) => tentar(() => abrirNoServidor({ numero, fundos: f, liberacao: { ...autorizacao, motivo } }), aoAbrir),
    });
  }

  const semPonto = fixo && estado.pontosCaixa.length === 0;
  return (
    <div className="sh sh-abertura">
      <form onSubmit={abrir}>
        <h1 className="sh-disp sh-titulo">Abrir o caixa</h1>
        <p>O turno do PDV é separado do formulário do Caixa Operacional Diário e não grava no faturamento.</p>
        {pendentes.length > 0 && (
          <Aviso tom="aviso" titulo="Há turno de dia anterior por conferir.">
            {noAparelho ? "Confira os caixas em Turno" : <Link to="/pdv/turno">Conferir os caixas</Link>} antes de abrir, ou peça a liberação de quem confere.
          </Aviso>
        )}
        <Seletor
          rotulo="Turno do Caixa Operacional Diário" valor={numero === 1 ? "1" : "2"} aoMudar={(v) => setNumero(v === "1" ? 1 : 2)}
          opcoes={[{ valor: "1", rotulo: "1º turno" }, { valor: "2", rotulo: "2º turno" }]}
        />
        {semPonto && <Aviso tom="aviso" titulo="Nenhum ponto de caixa ativo.">{noAparelho ? "Cadastre um ponto de caixa em Cadastros." : <Link to="/pdv/cadastros?aba=pontos">Cadastrar um ponto de caixa</Link>}</Aviso>}
        {fixo && estado.pontosCaixa.map((ponto, i) => (
          <Campo key={ponto.id} rotulo={estado.pontosCaixa.length === 1 ? "Fundo de troco (R$)" : `Fundo de troco · ${ponto.nome} (R$)`} inputMode="decimal"
            value={fundos[ponto.id] ?? ""} onChange={(e) => setFundos((atual) => ({ ...atual, [ponto.id]: e.target.value }))} onFocus={() => setPontoAtivo(ponto.id)} placeholder="0,00" autoFocus={i === 0}
            ajuda={fundos[ponto.id] && !Number.isNaN(centavos(fundos[ponto.id])) ? reais(centavos(fundos[ponto.id])) : "Dinheiro na gaveta antes da primeira venda"} />
        ))}
        {fixo && !semPonto && (
          <TecladoNumerico rotulo="fundo de troco" comVirgula desabilitado={ocupado}
            aoTeclar={(t) => teclarNoFundo((atual) => teclarNoTexto(atual, t, { decimal: true }))}
            aoApagar={() => teclarNoFundo((atual) => atual.slice(0, -1))} aoLimpar={() => teclarNoFundo(() => "")}
            aoConfirmar={() => void abrir()} textoDoOk="Abrir caixa" />
        )}
        {!fixo && <p>Caixa por pessoa: depois de abrir o turno, cada pessoa abre o próprio caixa, com o próprio fundo, em Turno do caixa.</p>}
        {erro && <Aviso tom="erro" titulo={erro} />}
        <Botao type="submit" tamanho="xg" cheio disabled={ocupado || semPonto}>{ocupado ? "Abrindo…" : `Abrir caixa do ${numero}º turno`}</Botao>
        {pendentes.length > 0 && <Botao variante="secundario" cheio disabled={ocupado || semPonto} onClick={pedirLiberacao}>Abrir com liberação</Botao>}
      </form>
      <PinDeSupervisor pedido={liberando} aoFechar={() => setLiberando(null)} />
    </div>
  );
}

function EscolhaDoTerminal({ estado, podeCadastrar, podeVender, aoEntrar }: { estado: EstadoPdv; podeCadastrar: boolean; podeVender: boolean; aoEntrar: () => void }) {
  const { ocupado, erro, rodar } = useAcao();
  const entrar = async (terminalId: string) => {
    const ok = await rodar(() => pdv.abrirSessao(terminalId));
    if (ok) aoEntrar();
  };
  return (
    <div className="pdv pdv-centro">
      <section className="pdv-cartao pdv-abertura" aria-labelledby="pdv-terminal-titulo">
        <h1 id="pdv-terminal-titulo">Em qual terminal você está?</h1>
        <p className="pdv-muted">{estado.turno!.numero}º turno aberto. Cada operador vende em um terminal por vez.</p>
        {!podeVender && <Alert tone="warning">Você pode consultar o PDV, mas não tem permissão para vender.</Alert>}
        {estado.terminais.length === 0 ? (
          <Alert tone="warning">
            Nenhum terminal cadastrado.{" "}
            {podeCadastrar ? <Link to="/pdv/cadastros?aba=terminais">Cadastrar um terminal</Link> : "Peça a quem cuida dos cadastros do PDV para cadastrar."}
          </Alert>
        ) : (
          <div className="pdv-terminais">
            {estado.terminais.map((t) => (
              <button key={t.id} type="button" className="pdv-terminal" disabled={ocupado || !podeVender} onClick={() => void entrar(t.id)}>
                <MonitorSmartphone size={22} aria-hidden />
                <strong>{t.nome}</strong>
                <small>{t.tipo === "CAIXA" ? "Caixa" : "Garçom"}</small>
              </button>
            ))}
          </div>
        )}
        {erro && <Alert tone="error">{erro}</Alert>}
      </section>
      {podeVender && <MinhaSenhaDoPdv />}
    </div>
  );
}
