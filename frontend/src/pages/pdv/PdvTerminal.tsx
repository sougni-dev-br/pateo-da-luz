import { LayoutGrid, LogOut, Repeat, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MutableRefObject } from "react";

import {
  aparelhoPdv, esquecerAparelho, EVENTO_APARELHO_INVALIDO, EVENTO_IDENTIFICACAO_NECESSARIA, pdv, tokenDoAparelho, usarAparelho,
  type EstadoPdv, type EuDoAparelho, type Identificado, type SenhaPorCodigo,
} from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import { BarraTopo, iniciais } from "../../ui";
import { CaixaNoAparelho } from "./CaixaNoAparelho";
import { GestaoNoAparelho } from "./GestaoNoAparelho";
import { GradeDeIdentificacao } from "./GradeDeIdentificacao";
import { InicioDoAparelho } from "./InicioDoAparelho";
import { Lancamento } from "./Lancamento";
import { MapaDeMesas } from "./MapaDeMesas";
import { eDeVenda, MenuDoAparelho, podeEntrar, ROTINAS, type Rotina, type RotinaDeGestao, type RotinaDeVenda } from "./MenuDoAparelho";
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
  const [naGestao, setNaGestao] = useState<RotinaDeGestao | "abrir-caixa" | null>(null);
  // A rotina escolhida no menu; `quem` chega depois do nome e da senha.
  const [escolha, setEscolha] = useState<{ rotina: RotinaDeVenda; quem: Identificado | null } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // A última venda de balcão que este aparelho abriu pela rotina: se ficou vazia, é retomada.
  const balcao = useRef<string | null>(null);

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

  const aoMenu = () => { setEscolha(null); setNaGestao(null); setAviso(null); void carregar(); };
  const comInicio = (conteudo: JSX.Element, aoVoltar?: () => void) => <InicioDoAparelho eu={eu} aoVoltar={aoVoltar}>{conteudo}</InicioDoAparelho>;
  const menu = comInicio(<MenuDoAparelho eu={eu} aviso={aviso} aoEscolher={(rotina) => void escolher(rotina)} aoAtualizar={() => void carregar()} />);

  async function escolher(rotina: Rotina) {
    setAviso(null);
    if (!eDeVenda(rotina)) return setNaGestao(rotina === "turno" && !eu!.turnoAberto ? "abrir-caixa" : rotina);
    // Aparelho pessoal já identificado não repete a senha; no compartilhado, cada entrada pede de novo.
    const quem = eu!.terminal.modo === "PESSOAL" ? eu!.identificacao : null;
    if (!quem) return setEscolha({ rotina, quem: null });
    try {
      await exigirPermissao(rotina, quem);
      setEscolha({ rotina, quem });
    } catch (falha) {
      if (falha instanceof SemPermissao) return setAviso(falha.message);
      // O servidor já não reconhece a identificação guardada: pede nome e senha de novo.
      setEscolha({ rotina, quem: null });
      void carregar();
    }
  }

  async function identificado(rotina: RotinaDeVenda, quem: Identificado) {
    await entrarNaRotina(rotina, quem);
    setEscolha({ rotina, quem });
  }

  if (naGestao === "abrir-caixa") return <GestaoNoAparelho gestores={eu.gestores} abridores={eu.abridores} pelaAtendente={(eu.quemAbreOTurno ?? "GESTOR") !== "GESTOR"} aoSair={aoMenu} abrirCaixa={menu} />;
  if (naGestao) return <GestaoNoAparelho gestores={naGestao === "fechar" ? eu.fechadores ?? [] : eu.gestores} aoSair={aoMenu} rotina={naGestao} />;
  if (!escolha || eu.ocupado || !eu.turnoAberto) return menu;
  const { rotina, quem } = escolha;
  if (!quem) {
    return comInicio(<GradeDeIdentificacao pessoas={eu.pessoas} aoIdentificar={(novo) => identificado(rotina, novo)} />, aoMenu);
  }
  return <Atendimento eu={eu} identificado={quem} rotina={rotina} aoMenu={aoMenu} balcao={balcao} />;
}

class SemPermissao extends Error {}

// "Fui eu" vale até o aparelho recarregar: o servidor devolve o aviso a cada identificação até a pessoa trocar a senha.
const cientes = new Set<string>();
const chaveDoAviso = (q: Identificado) => `${q.operadorId}|${q.senhaPorCodigo?.definidaEm ?? ""}`;
const jaCiente = (q: Identificado) => cientes.has(chaveDoAviso(q));
const marcarCiente = (q: Identificado) => { cientes.add(chaveDoAviso(q)); };

async function exigirPermissao(rotina: RotinaDeVenda, quem: Identificado) {
  const pessoa = await aparelhoPdv.pessoa();
  if (!podeEntrar(rotina, pessoa)) throw new SemPermissao(`${quem.nome} não tem permissão para ${ROTINAS[rotina].rotulo}.`);
}

/** Depois da senha: entra só quem tem permissão para a rotina; quem não tem tem a identificação encerrada. */
async function entrarNaRotina(rotina: RotinaDeVenda, quem: Identificado) {
  try {
    await exigirPermissao(rotina, quem);
  } catch (falha) {
    await aparelhoPdv.sair().catch(() => undefined);
    throw falha;
  }
}

/** O mesmo mapa e a mesma conta do PDV do ERP, com o chip de quem está lançando. */
function Atendimento({ eu, identificado, rotina, aoMenu, balcao }: {
  eu: EuDoAparelho; identificado: Identificado; rotina: RotinaDeVenda; aoMenu: () => void; balcao: MutableRefObject<string | null>;
}) {
  const [quem, setQuem] = useState(identificado);
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const [contaAberta, setContaAberta] = useState<string | null>(null);
  const [pedeIdentificacao, setPedeIdentificacao] = useState(false);
  const [pessoas, setPessoas] = useState(eu.pessoas);
  const [erro, setErro] = useState<string | null>(null);
  // Caixa e Cupons só se alcançam pelo menu: dentro da venda não há atalho que pule a conferência da permissão.
  // "Refazer a conta" sai do Caixa para a conta nova.
  // Vale só para quem refez: outra pessoa que se identifique volta à rotina que escolheu no menu.
  const [saiuDoCaixa, setSaiuDoCaixa] = useState<string | null>(null);
  const noCaixa = saiuDoCaixa !== quem.operadorId && (rotina === "caixa" || rotina === "cupons");
  // Balcão abre a venda uma vez, na entrada; voltar ao mapa não abre outra.
  const [abrirBalcao, setAbrirBalcao] = useState(rotina === "balcao");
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
    else aoMenu();
  }

  /** No compartilhado, voltar ao menu encerra a identificação: a próxima rotina pede a senha de novo. */
  async function irAoMenu() {
    if (compartilhado) await aparelhoPdv.sair().catch(() => undefined);
    aoMenu();
  }

  const grade = pedeIdentificacao && (
    <GradeDeIdentificacao sobreposta pessoas={pessoas} aoVoltar={() => void irAoMenu()} aoIdentificar={async (novo) => {
      await entrarNaRotina(rotina, novo);
      setQuem(novo);
      setPedeIdentificacao(false);
    }} />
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
              <button type="button" className="sh-topo__botao" onClick={() => void irAoMenu()}>
                <LayoutGrid size={20} aria-hidden />
                <span className="sh-topo__texto">Menu</span>
              </button>
              {quemLanca}
            </>
          )}
        />
      )}
      {erro && <Alert tone="error" role="alert">{erro}</Alert>}
      {quem.senhaPorCodigo && !jaCiente(quem) && <AvisoDeSenhaPorCodigo key={`aviso-${quem.operadorId}`} aviso={quem.senhaPorCodigo} aoFechar={() => { marcarCiente(quem); setQuem({ ...quem, senhaPorCodigo: null }); }} />}
      {noCaixa && estado.turno
        ? <CaixaNoAparelho key={quem.operadorId} turnoId={estado.turno.id} euId={quem.operadorId} diaDoTurno={estado.turno.dataOperacional} identificando={Boolean(pedeIdentificacao)} abaInicial={rotina === "cupons" ? "cupons" : undefined}
            aoAbrirConta={(pedidoId) => { setContaAberta(pedidoId); setSaiuDoCaixa(quem.operadorId); }} />
        : estado.sessao && (contaAberta
        ? <Lancamento pedidoId={contaAberta} configuracao={estado.configuracao} aoVoltar={() => setContaAberta(null)} aoTrocarDeConta={setContaAberta} acoesDoTopo={quemLanca} operadorId={quem.operadorId} />
        : <MapaDeMesas key={quem.operadorId} sessaoId={estado.sessao.id} podeVender aoAbrirConta={setContaAberta}
            abrirBalcao={abrirBalcao} aoTomarBalcao={() => setAbrirBalcao(false)} balcao={balcao} />)}
      {grade}
    </main>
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
    <div className="sh-aviso-senha" role="status">
      <div className="sh-aviso-senha__linha">
        <ShieldAlert size={16} aria-hidden />
        <p>
          <strong>Sua senha foi definida por código</strong> em {quandoFoi(aviso.definidaEm)}{aviso.aparelho ? `, no aparelho ${aviso.aparelho}` : ""}. Não foi você? Troque agora e avise o gestor.
        </p>
        {!trocando && (
          <>
            <Button size="sm" variant="secondary" onClick={() => setTrocando(true)}>Trocar minha senha</Button>
            <Button size="sm" variant="secondary" onClick={aoFechar}>Fui eu</Button>
          </>
        )}
      </div>
      {trocando && (
        <form className="pdv-form" onSubmit={trocar} autoComplete="off">
          <TextField label="Senha atual" type="password" autoComplete="new-password" inputMode="numeric" value={atual} onChange={(ev) => setAtual(digitos(ev.target.value))} autoFocus />
          <TextField label="Nova senha" type="password" autoComplete="new-password" inputMode="numeric" value={nova} onChange={(ev) => setNova(digitos(ev.target.value))} />
          {erro && <Alert tone="error" role="alert">{erro}</Alert>}
          <div className="pdv-acoes pdv-acoes-esquerda">
            <Button size="sm" type="submit" disabled={enviando || atual.length !== 6 || nova.length !== 6}>{enviando ? "Trocando…" : "Trocar"}</Button>
            <Button size="sm" type="button" variant="secondary" onClick={() => setTrocando(false)}>Cancelar</Button>
          </div>
        </form>
      )}
    </div>
  );
}
