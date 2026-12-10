import { ArrowLeft, LogOut, Repeat, Wallet } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useState, type FormEvent, type ReactNode } from "react";

import {
  aparelhoPdv, esquecerAparelho, EVENTO_APARELHO_INVALIDO, EVENTO_IDENTIFICACAO_NECESSARIA, pdv, tokenDoAparelho, usarAparelho,
  type CaixasDoTurno as ListaDeCaixas, type EstadoPdv, type EuDoAparelho, type Identificado, type SenhaPorCodigo,
} from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import { BarraTopo, iniciais } from "../../ui";
import { CaixasDoTurno, Movimento } from "./CaixasDoTurno";
import { GestaoNoAparelho } from "./GestaoNoAparelho";
import { GradeDeIdentificacao } from "./GradeDeIdentificacao";
import { CaixaIndisponivel, InicioDoAparelho } from "./InicioDoAparelho";
import { Lancamento } from "./Lancamento";
import { MapaDeMesas } from "./MapaDeMesas";
import { Pareamento } from "./Pareamento";
import "./pdv.css";
import "./pdv-terminal.css";
import "./venda.css";
import { ChipsDaLoja, useSituacaoDaLoja } from "./SituacaoDaLoja";

/**
 * /pdv-terminal: o PDV do aparelho pareado, fora do login do ERP (decisão D7). O aparelho fica logado (só o
 * gestor revoga); quem lança se identifica com nome e senha do PDV. Sem token: tela de pareamento.
 */
export default function PdvTerminal() {
  const [pareado, setPareado] = useState(() => Boolean(tokenDoAparelho()));

  // Enquanto esta tela está aberta, as chamadas do PDV vão para /pdv-aparelho, com o token do aparelho (nunca o login
  // do ERP). Ao sair, voltam ao ERP: o PDV e o fiscal do ERP não podem herdar o modo do aparelho. Efeito de layout:
  // roda antes dos efeitos passivos das telas filhas, que são os que chamam o servidor. Tela filha não chama o servidor
  // em useLayoutEffect próprio (esse rodaria antes deste).
  useLayoutEffect(() => {
    usarAparelho(true);
    return () => usarAparelho(false);
  }, []);

  useEffect(() => {
    const desparear = () => { esquecerAparelho(); setPareado(false); };
    window.addEventListener(EVENTO_APARELHO_INVALIDO, desparear);
    return () => window.removeEventListener(EVENTO_APARELHO_INVALIDO, desparear);
  }, []);

  return pareado ? <AparelhoPareado /> : <Pareamento aoParear={() => setPareado(true)} />;
}

function AparelhoPareado() {
  const [eu, setEu] = useState<EuDoAparelho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [naGestao, setNaGestao] = useState<"painel" | "abrir-caixa" | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setEu(await aparelhoPdv.eu());
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível falar com o servidor.");
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!eu) {
    return (
      <main className="pdv pdv-centro pdvt-tela">
        {erro ? <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert> : <p className="pdv-muted">Carregando o PDV…</p>}
      </main>
    );
  }

  const sairDaGestao = () => { setNaGestao(null); void carregar(); };
  if (naGestao === "painel") return <GestaoNoAparelho gestores={eu.gestores} aoSair={sairDaGestao} />;
  const comInicio = (conteudo: ReactNode) => <InicioDoAparelho eu={eu} aoAbrirGestao={() => setNaGestao("painel")}>{conteudo}</InicioDoAparelho>;

  if (eu.ocupado || !eu.turnoAberto) {
    const inicio = comInicio(<CaixaIndisponivel eu={eu} aoAbrirCaixa={() => setNaGestao("abrir-caixa")} aoAtualizar={() => void carregar()} />);
    // Abrir o caixa: primeiro a senha do gerente (por cima do início), depois o turno e o fundo de troco.
    return naGestao ? <GestaoNoAparelho gestores={eu.gestores} aoSair={sairDaGestao} abrirCaixa={inicio} /> : inicio;
  }

  if (!eu.identificacao) {
    return comInicio(<GradeDeIdentificacao pessoas={eu.pessoas} aoIdentificar={(quem) => setEu({ ...eu, identificacao: quem })} />);
  }
  return <Atendimento eu={eu} identificado={eu.identificacao} aoTrocar={() => void carregar()} />;
}

/** O mesmo mapa e a mesma conta do PDV do ERP, com o chip de quem está lançando. */
function Atendimento({ eu, identificado, aoTrocar }: { eu: EuDoAparelho; identificado: Identificado; aoTrocar: () => void }) {
  const [quem, setQuem] = useState(identificado);
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const [contaAberta, setContaAberta] = useState<string | null>(null);
  const [pedeIdentificacao, setPedeIdentificacao] = useState(false);
  const [pessoas, setPessoas] = useState(eu.pessoas);
  const [erro, setErro] = useState<string | null>(null);
  const [noCaixa, setNoCaixa] = useState(false);
  const situacao = useSituacaoDaLoja();
  const compartilhado = eu.terminal.modo === "COMPARTILHADO";

  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let vivo = true;
    setErro(null);
    pdv.estado()
      .then((novo) => { if (vivo) setEstado(novo); })
      .catch((falha: unknown) => { if (vivo) setErro(falha instanceof Error ? falha.message : "Não foi possível carregar o PDV."); });
    return () => { vivo = false; };
  }, [quem, tentativa]);

  // Janela vencida, "trocar" ou senha bloqueada: a grade aparece por cima, sem desmontar a conta (o rascunho fica).
  useEffect(() => {
    const pedir = () => {
      setPedeIdentificacao(true);
      aparelhoPdv.eu().then((atual) => setPessoas(atual.pessoas)).catch(() => undefined);
    };
    window.addEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, pedir);
    return () => window.removeEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, pedir);
  }, []);

  async function sair() {
    try {
      await aparelhoPdv.sair();
    } catch {
      // Sem rede, a identificação vence sozinha (janela ou turno); a tela pede o nome de novo de qualquer jeito.
    }
    if (compartilhado) setPedeIdentificacao(true);
    else aoTrocar();
  }

  const grade = pedeIdentificacao && (
    <GradeDeIdentificacao sobreposta pessoas={pessoas} aoIdentificar={(novo) => { setQuem(novo); setPedeIdentificacao(false); }} />
  );

  // Sem estado ainda (falhou ou a identificação venceu no meio): a grade aparece por cima e há como tentar de novo.
  if (!estado) {
    return (
      <main className="pdv pdv-centro pdvt-tela">
        {erro
          ? <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</Button></Alert>
          : <p className="pdv-muted">Carregando o PDV…</p>}
        {grade}
      </main>
    );
  }

  const quemLanca = (
    <button type="button" className="sh-topo__botao" onClick={() => void sair()}
      aria-label={`${compartilhado ? "Trocar" : "Sair"}: lançando como ${quem.nome}`}>
      <span className="sh-quem-lanca__sigla" aria-hidden>{iniciais(quem.nome)}</span>
      <span className="sh-quem-lanca__nome">{quem.nome}</span>
      {compartilhado ? <Repeat size={18} aria-hidden /> : <LogOut size={18} aria-hidden />}
    </button>
  );
  const naConta = !noCaixa && Boolean(estado.sessao && contaAberta);

  return (
    <main className="pdv sh sh-venda sh-atendimento">
      {!naConta && (
        <BarraTopo
          titulo={estado.turno ? `${estado.turno.numero}º turno` : "Sem turno"} subtitulo={eu.terminal.nome}
          chips={<ChipsDaLoja situacao={situacao} soProblemas />}
          acoes={(
            <>
              {quemLanca}
              {estado.turno && (
                <button type="button" className="sh-topo__botao" aria-pressed={noCaixa} onClick={() => setNoCaixa((v) => !v)}>
                  {noCaixa ? <ArrowLeft size={20} aria-hidden /> : <Wallet size={20} aria-hidden />}
                  <span className="sh-topo__texto">{noCaixa ? "Voltar às mesas" : "Caixa"}</span>
                </button>
              )}
            </>
          )}
        />
      )}
      {erro && <Alert tone="error">{erro}</Alert>}
      {quem.senhaPorCodigo && <AvisoDeSenhaPorCodigo key={quem.operadorId} aviso={quem.senhaPorCodigo} aoFechar={() => setQuem({ ...quem, senhaPorCodigo: null })} />}
      {noCaixa && estado.turno
        ? <CaixaNoAparelho key={quem.operadorId} turnoId={estado.turno.id} euId={quem.operadorId} />
        : estado.sessao && (contaAberta
        ? <Lancamento pedidoId={contaAberta} configuracao={estado.configuracao} aoVoltar={() => setContaAberta(null)} aoTrocarDeConta={setContaAberta} acoesDoTopo={quemLanca} />
        : <MapaDeMesas key={quem.operadorId} sessaoId={estado.sessao.id} podeVender aoAbrirConta={setContaAberta} />)}
      {grade}
    </main>
  );
}

/**
 * Caixa no aparelho: abrir o próprio caixa (por pessoa), sangria e suprimento, entrega às cegas e conferência,
 * sempre como a pessoa identificada. Abrir e encerrar o turno ficam no ERP. Quem pode o quê decide o servidor.
 */
function CaixaNoAparelho({ turnoId, euId }: { turnoId: string; euId: string }) {
  const [lista, setLista] = useState<ListaDeCaixas | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setLista(await pdv.caixas(turnoId));
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível carregar os caixas.");
    }
  }, [turnoId]);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!lista) {
    return erro
      ? <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert>
      : <p className="pdv-muted">Carregando os caixas…</p>;
  }
  return (
    <div className="pdvt-caixa">
      {erro && <Alert tone="error">{erro}</Alert>}
      <CaixasDoTurno lista={lista} euId={euId} podeEntregar pedeSenha aoMudar={() => void carregar()} />
      {lista.turno.status === "ABERTO" && <Movimento turnoId={turnoId} caixas={lista} aoSalvar={() => void carregar()} />}
    </div>
  );
}

const quandoFoi = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/**
 * Primeira entrada depois de a senha ser definida por código (A1 §8.4): se não foi a própria pessoa, o gestor pode
 * ter escolhido a senha por ela. Ela troca na hora, com a senha atual.
 */
function AvisoDeSenhaPorCodigo({ aviso, aoFechar }: { aviso: SenhaPorCodigo; aoFechar: () => void }) {
  const [trocando, setTrocando] = useState(false);
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const digitos = (v: string) => v.replace(/\D/g, "").slice(0, 6);

  async function trocar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      await aparelhoPdv.trocarSenha(atual, nova);
      aoFechar();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível trocar a senha.");
    } finally {
      setAtual("");
      setNova("");
      setEnviando(false);
    }
  }

  return (
    <Alert tone="warning" title="Sua senha foi definida por código">
      Em {quandoFoi(aviso.definidaEm)}{aviso.aparelho ? `, no aparelho ${aviso.aparelho}` : ""}. Se não foi você, avise o gestor e troque a senha agora.
      {!trocando ? (
        <div className="pdv-acoes pdv-acoes-esquerda">
          <Button size="sm" onClick={() => setTrocando(true)}>Trocar minha senha</Button>
          <Button size="sm" variant="secondary" onClick={aoFechar}>Fui eu</Button>
        </div>
      ) : (
        <form className="pdv-form" onSubmit={trocar} autoComplete="off">
          <TextField label="Senha atual" type="password" inputMode="numeric" value={atual} onChange={(ev) => setAtual(digitos(ev.target.value))} autoFocus />
          <TextField label="Nova senha" type="password" inputMode="numeric" value={nova} onChange={(ev) => setNova(digitos(ev.target.value))} />
          {erro && <Alert tone="error">{erro}</Alert>}
          <div className="pdv-acoes pdv-acoes-esquerda">
            <Button size="sm" type="submit" disabled={enviando || atual.length !== 6 || nova.length !== 6}>{enviando ? "Trocando…" : "Trocar"}</Button>
            <Button size="sm" type="button" variant="secondary" onClick={() => setTrocando(false)}>Cancelar</Button>
          </div>
        </form>
      )}
    </Alert>
  );
}
