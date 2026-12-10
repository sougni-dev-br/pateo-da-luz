import { ArrowLeft, LogOut, RefreshCw, ShieldCheck, UserRound, Wallet } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useState, type FormEvent } from "react";

import {
  aparelhoPdv, esquecerAparelho, EVENTO_APARELHO_INVALIDO, EVENTO_IDENTIFICACAO_NECESSARIA, pdv, tokenDoAparelho, usarAparelho,
  type CaixasDoTurno as ListaDeCaixas, type EstadoPdv, type EuDoAparelho, type Identificado, type SenhaPorCodigo,
} from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import { CaixasDoTurno, Movimento } from "./CaixasDoTurno";
import { GestaoNoAparelho } from "./GestaoNoAparelho";
import { GradeDeIdentificacao } from "./GradeDeIdentificacao";
import { Lancamento } from "./Lancamento";
import { MapaDeMesas } from "./MapaDeMesas";
import "./pdv.css";
import "./pdv-terminal.css";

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

function Pareamento({ aoParear }: { aoParear: () => void }) {
  const [codigo, setCodigo] = useState("");
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function parear(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      await aparelhoPdv.parear(codigo, nome.trim());
      aoParear();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível parear.");
    } finally {
      setEnviando(false);
    }
  }

  // XXXX-XXXX, só letras e números, maiúsculas: o código é lido numa tela e digitado em outra.
  const formatar = (valor: string) => {
    const limpo = valor.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    return limpo.length > 4 ? `${limpo.slice(0, 4)}-${limpo.slice(4)}` : limpo;
  };

  return (
    <main className="pdv pdv-centro pdvt-tela">
      <form className="pdv-cartao pdv-abertura" onSubmit={parear} autoComplete="off">
        <h1>Parear este aparelho</h1>
        <p className="pdv-muted">
          O gestor gera o código no ERP, em Cadastros do PDV › Aparelhos. O código vale 10 minutos e serve uma vez só.
          Depois disso este aparelho fica conectado, mesmo fechando o navegador.
        </p>
        <TextField label="Código de pareamento" value={codigo} onChange={(e) => setCodigo(formatar(e.target.value))}
          placeholder="ABCD-EF23" autoFocus inputMode="text" autoCapitalize="characters" spellCheck={false} />
        <TextField label="Nome deste aparelho (opcional)" value={nome} maxLength={40} onChange={(e) => setNome(e.target.value)}
          placeholder="Ex.: PC do salão" hint="Aparece na lista de aparelhos do gestor." />
        {erro && <Alert tone="error">{erro}</Alert>}
        <Button type="submit" disabled={enviando || codigo.replace("-", "").length !== 8}>{enviando ? "Pareando…" : "Parear"}</Button>
      </form>
    </main>
  );
}

function AparelhoPareado() {
  const [eu, setEu] = useState<EuDoAparelho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [naGestao, setNaGestao] = useState(false);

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

  if (naGestao) return <GestaoNoAparelho gestores={eu.gestores} aoSair={() => { setNaGestao(false); void carregar(); }} />;
  const botaoDaGestao = eu.gestores.length > 0 && (
    <Button variant="secondary" leadingIcon={<ShieldCheck size={16} aria-hidden />} onClick={() => setNaGestao(true)}>Gestão</Button>
  );

  const aviso = eu.ocupado ?? (!eu.turnoAberto ? "O caixa ainda não foi aberto. Peça ao gestor para abrir o turno, aqui em Gestão ou no ERP." : null);
  if (aviso) {
    return (
      <main className="pdv pdv-centro pdvt-tela">
        <section className="pdv-cartao pdv-abertura">
          <h1>{eu.terminal.nome}</h1>
          <Alert tone="warning">{aviso}</Alert>
          <Button variant="secondary" leadingIcon={<RefreshCw size={16} aria-hidden />} onClick={() => void carregar()}>Atualizar</Button>
          {botaoDaGestao}
        </section>
      </main>
    );
  }

  if (!eu.identificacao) {
    return (
      <main className="pdvt-tela">
        <GradeDeIdentificacao pessoas={eu.pessoas} aoIdentificar={(quem) => setEu({ ...eu, identificacao: quem })} />
        {botaoDaGestao && <div className="pdv-acoes pdvt-gestao">{botaoDaGestao}</div>}
      </main>
    );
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

  return (
    <main className="pdv pdvt-tela">
      <header className="pdv-barra">
        <div className="pdv-barra-info">
          <strong>{estado.turno ? `${estado.turno.numero}º turno` : "Sem turno"}</strong>
          <span>{eu.terminal.nome}</span>
        </div>
        {estado.turno && (
          <Button size="sm" variant="secondary" aria-pressed={noCaixa}
            leadingIcon={noCaixa ? <ArrowLeft size={16} aria-hidden /> : <Wallet size={16} aria-hidden />}
            onClick={() => setNoCaixa((v) => !v)}>
            {noCaixa ? "Voltar às mesas" : "Caixa"}
          </Button>
        )}
        <div className="pdvt-chip" role="status">
          <UserRound size={16} aria-hidden />
          <span>Lançando como <strong>{quem.nome}</strong></span>
          <button type="button" className="pdv-link" onClick={() => void sair()}>
            {compartilhado ? "trocar" : <><LogOut size={14} aria-hidden /> sair</>}
          </button>
        </div>
      </header>
      {erro && <Alert tone="error">{erro}</Alert>}
      {quem.senhaPorCodigo && <AvisoDeSenhaPorCodigo key={quem.operadorId} aviso={quem.senhaPorCodigo} aoFechar={() => setQuem({ ...quem, senhaPorCodigo: null })} />}
      {noCaixa && estado.turno
        ? <CaixaNoAparelho key={quem.operadorId} turnoId={estado.turno.id} euId={quem.operadorId} />
        : estado.sessao && (contaAberta
        ? <Lancamento pedidoId={contaAberta} configuracao={estado.configuracao} aoVoltar={() => setContaAberta(null)} aoTrocarDeConta={setContaAberta} />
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
