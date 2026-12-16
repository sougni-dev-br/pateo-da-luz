import { LogOut, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";

import { EVENTO_GESTOR_NEGADO, pdv, usarGestor, type EstadoPdv, type EuDoAparelho } from "../../api/pdv";
import { Alert, Button } from "../../design-system";
import { Aviso, BarraTopo, Botao, BotaoAtendente, Painel, TAMANHO_DO_PIN, TecladoPIN } from "../../ui";
import { AtualizacaoDoPdv } from "./AtualizacaoDoPdv";
import { CadastrosDoPdv } from "./CadastrosDoPdv";
import { FecharCaixaNoAparelho } from "./FecharCaixaNoAparelho";
import { FiscalDoPdv } from "./fiscal/FiscalDoPdv";
import { gestoresDaRotina, ROTINAS, type RotinaDeGestao } from "./MenuDoAparelho";
import { AberturaDoTurno } from "./Pdv";
import { Relatorios } from "./relatorios/Relatorios";
import { TurnoDoCaixa } from "./TurnoDoCaixa";
import { mensagemDe } from "./useAcao";
import { useEuNoPdv } from "./useEuNoPdv";
import "./entrada.css";

/** Parado tanto tempo, a gestão fecha sozinha e apaga nome e senha da memória. Tela apagada ou em segundo plano: na hora. */
export const GESTAO_PARADA_MS = 90 * 1000;

type Gestor = EuDoAparelho["gestores"][number];
type Aba = "turno" | "cadastros" | "fiscal" | "atualizacao";

/**
 * Gestão no aparelho, sem o ERP (A1 §8.1): quem administra os cadastros do PDV escolhe o nome e digita a senha do
 * PDV. Nome e senha ficam só em memória e vão em cada chamada; o servidor confere de novo a cada ação. Sair, ficar
 * parado ou ter a senha recusada apaga os dois.
 */
export function GestaoNoAparelho({ gestores: todos, abridores = [], pelaAtendente = false, aoSair, abrirCaixa, rotina = "turno" }: {
  gestores: Gestor[];
  /** Quem abre o turno sem ser gestor, quando a loja deixou (a lista vem vazia quando só o gestor abre). */
  abridores?: Array<{ id: string; nome: string }>;
  pelaAtendente?: boolean;
  aoSair: () => void;
  /** A rotina escolhida no menu inicial. */
  rotina?: RotinaDeGestao;
  /** Veio de "Abrir caixa": esta é a tela de início, que fica atrás do PIN; aberto o turno, a gestão fecha. */
  abrirCaixa?: ReactNode;
}) {
  const [dentro, setDentro] = useState<Gestor | null>(null);
  const dosGestores = gestoresDaRotina(todos, rotina);
  // "Abrir caixa" aceita também quem a loja deixou abrir; as outras rotinas continuam só para o gestor.
  const gestores: Gestor[] = abrirCaixa && pelaAtendente
    ? [...dosGestores, ...abridores.filter((a) => !dosGestores.some((g) => g.id === a.id))]
    : dosGestores;

  const sair = useCallback(() => {
    usarGestor(null);
    setDentro(null);
    aoSair();
  }, [aoSair]);

  // Ao desmontar por qualquer caminho, nada do gestor fica para as chamadas seguintes.
  useEffect(() => () => usarGestor(null), []);

  // Já dentro, senha recusada ou bloqueada (o servidor confere a cada ação): sai. Na entrada, o erro fica na tela.
  useEffect(() => {
    if (!dentro) return undefined;
    window.addEventListener(EVENTO_GESTOR_NEGADO, sair);
    return () => window.removeEventListener(EVENTO_GESTOR_NEGADO, sair);
  }, [dentro, sair]);

  useEffect(() => {
    if (!dentro) return undefined;
    let timer = window.setTimeout(sair, GESTAO_PARADA_MS);
    const mexeu = () => { window.clearTimeout(timer); timer = window.setTimeout(sair, GESTAO_PARADA_MS); };
    const escondeu = () => { if (document.visibilityState === "hidden") sair(); };
    window.addEventListener("pointerdown", mexeu);
    window.addEventListener("keydown", mexeu);
    document.addEventListener("visibilitychange", escondeu);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", mexeu);
      window.removeEventListener("keydown", mexeu);
      document.removeEventListener("visibilitychange", escondeu);
    };
  }, [dentro, sair]);

  if (!dentro && abrirCaixa) return <>{abrirCaixa}<SenhaParaAbrir gestores={gestores} aoEntrar={setDentro} aoCancelar={sair} /></>;
  if (!dentro) return <EntradaDoGestor rotina={rotina} gestores={gestores} aoEntrar={setDentro} aoVoltar={sair} />;
  // Quem entra pelo painel pode não administrar nada: não vê as abas da gestão.
  if (rotina === "relatorios") return <Relatorios aoVoltar={sair} />;
  if (rotina === "fechar") return <FecharCaixaNoAparelho pessoa={dentro} aoSair={sair} />;
  if (abrirCaixa) {
    // Veio de "Abrir caixa": só o turno e o fundo de troco, sem as abas da gestão.
    return (
      <main className="sh sh-inicio">
        <BarraTopo titulo="Abrir caixa" subtitulo={dentro.nome} aoVoltar={sair} />
        <TurnoNaGestao aoAbrirCaixa={sair} pelaAtendente={pelaAtendente} />
      </main>
    );
  }
  return <PainelDaGestao gestor={dentro} rotina={rotina} aoSair={sair} />;
}

/** Escolhe o nome e digita a senha. Só guarda a senha depois de o servidor aceitar. */
function useSenhaDoGestor(aoEntrar: (gestor: Gestor) => void) {
  const [escolhido, setEscolhido] = useState<Gestor | null>(null);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const escolher = (gestor: Gestor | null) => { setEscolhido(gestor); setSenha(""); setErro(null); };

  async function entrar() {
    if (!escolhido || senha.length !== TAMANHO_DO_PIN || enviando) return;
    setEnviando(true);
    setErro(null);
    usarGestor({ id: escolhido.id, senha });
    try {
      await pdv.eu();
      aoEntrar(escolhido);
    } catch (falha) {
      usarGestor(null);
      setErro(mensagemDe(falha));
    } finally {
      setSenha("");
      setEnviando(false);
    }
  }

  return { escolhido, escolher, senha, setSenha, erro, enviando, entrar };
}

function PainelDaSenha({ senha, rotulo }: { senha: ReturnType<typeof useSenhaDoGestor>; rotulo: string }) {
  const { escolhido, escolher, erro, enviando } = senha;
  if (!escolhido) return null;
  return (
    <div className="sh-senha">
      {erro && <Aviso tom="erro" titulo={erro} />}
      <TecladoPIN valor={senha.senha} aoMudar={senha.setSenha} aoConfirmar={() => void senha.entrar()} ocupado={enviando} rotuloConfirmar={enviando ? "Entrando…" : rotulo} />
      <Botao variante="secundario" cheio onClick={() => escolher(null)} disabled={enviando}>Não sou {escolhido.nome}</Botao>
    </div>
  );
}

const SEM_GESTOR = "Ninguém com senha do PDV administra os cadastros. Peça a quem usa o ERP para dar essa permissão.";

function NomesDosGestores({ gestores, aoEscolher }: { gestores: Gestor[]; aoEscolher: (gestor: Gestor) => void }) {
  if (gestores.length === 0) return <Aviso tom="aviso" titulo={SEM_GESTOR} />;
  return (
    <div className="sh-senha__nomes">
      {gestores.map((g) => <BotaoAtendente key={g.id} nome={g.nome} onClick={() => aoEscolher(g)} />)}
    </div>
  );
}

function EntradaDoGestor({ rotina, gestores, aoEntrar, aoVoltar }: { rotina: RotinaDeGestao; gestores: Gestor[]; aoEntrar: (gestor: Gestor) => void; aoVoltar: () => void }) {
  const senha = useSenhaDoGestor(aoEntrar);
  const painel = rotina === "relatorios";
  return (
    <main className="sh sh-inicio">
      <BarraTopo titulo={ROTINAS[rotina].rotulo} aoVoltar={aoVoltar} />
      <section className="sh-quem">
        <p>
          Só entra quem {rotina === "fechar" ? "abre ou confere caixa" : painel ? "tem permissão para ver os relatórios" : "administra os cadastros do PDV"}. A senha é conferida a cada ação no servidor e esquecida ao sair, ao apagar a tela ou
          depois de 90 segundos parado.
        </p>
        <NomesDosGestores gestores={gestores} aoEscolher={senha.escolher} />
      </section>
      <Painel aberta={Boolean(senha.escolhido)} aoFechar={() => senha.escolher(null)} titulo={senha.escolhido?.nome ?? ""} descricao="Digite a sua senha do PDV.">
        <PainelDaSenha senha={senha} rotulo={rotina === "fechar" ? "Fechar o caixa" : painel ? "Ver o painel" : "Entrar na gestão"} />
      </Painel>
    </main>
  );
}

/** Tela 3b: a senha do gerente por cima do início, para abrir o caixa. */
function SenhaParaAbrir({ gestores, aoEntrar, aoCancelar }: { gestores: Gestor[]; aoEntrar: (gestor: Gestor) => void; aoCancelar: () => void }) {
  const senha = useSenhaDoGestor(aoEntrar);
  const unico = gestores.length === 1 ? gestores[0] : null;
  const { escolhido, escolher } = senha;
  useEffect(() => { if (unico && !escolhido) escolher(unico); }, [unico]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Painel aberta aoFechar={aoCancelar} titulo="PIN do gerente" descricao={escolhido ? `Para abrir o caixa, ${escolhido.nome} digita a senha.` : "Quem vai abrir o caixa?"}>
      {escolhido ? <PainelDaSenha senha={senha} rotulo="Confirmar" /> : <NomesDosGestores gestores={gestores} aoEscolher={escolher} />}
    </Painel>
  );
}

function PainelDaGestao({ gestor, rotina, aoSair }: { gestor: Gestor; rotina: Exclude<RotinaDeGestao, "relatorios" | "fechar">; aoSair: () => void }) {
  const [aba, setAba] = useState<Aba>(rotina === "rastreabilidade" ? "turno" : rotina);
  const [, setParametros] = useSearchParams();
  // Cada aba tem as próprias sub-abas no endereço: ao trocar, a anterior não fica para trás.
  const irPara = (nova: Aba) => { setAba(nova); setParametros(nova === "turno" ? { aba: "turno" } : {}, { replace: true }); };
  // O Turno do caixa guarda a aba no endereço: a rotina escolhida no menu decide onde ele abre.
  useEffect(() => { setParametros({ aba: rotina === "rastreabilidade" ? "rastreabilidade" : "turno" }, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="pdv pdvt-tela">
      <header className="pdv-barra">
        <div className="pdv-barra-info">
          <strong>Gestão do PDV</strong>
          <span>sem o ERP</span>
        </div>
        <nav className="pdv-segmentos" aria-label="Gestão do PDV">
          <Button size="sm" variant={aba === "turno" ? "primary" : "secondary"} aria-pressed={aba === "turno"} onClick={() => irPara("turno")}>Turno</Button>
          <Button size="sm" variant={aba === "cadastros" ? "primary" : "secondary"} aria-pressed={aba === "cadastros"} onClick={() => irPara("cadastros")}>Cadastros</Button>
          <Button size="sm" variant={aba === "fiscal" ? "primary" : "secondary"} aria-pressed={aba === "fiscal"} onClick={() => irPara("fiscal")}>Fiscal</Button>
          <Button size="sm" variant={aba === "atualizacao" ? "primary" : "secondary"} aria-pressed={aba === "atualizacao"} onClick={() => irPara("atualizacao")}>Atualização</Button>
        </nav>
        <div className="pdvt-chip" role="status">
          <ShieldCheck size={16} aria-hidden />
          <span>Gestão como <strong>{gestor.nome}</strong></span>
          <button type="button" className="pdv-link" onClick={aoSair}><LogOut size={14} aria-hidden /> sair</button>
        </div>
      </header>
      {aba === "turno" && <TurnoNaGestao />}
      {aba === "cadastros" && <CadastrosDoPdv noAparelho />}
      {aba === "fiscal" && <FiscalDoPdv noAparelho />}
      {aba === "atualizacao" && <AtualizacaoDoPdv />}
    </main>
  );
}

/** Sem turno: abrir (com liberação, se houver dia anterior por conferir) e tratar o que ficou. Com turno: o Turno do caixa do ERP, sem o que é só do ERP. */
function TurnoNaGestao({ aoAbrirCaixa, pelaAtendente = false }: { aoAbrirCaixa?: () => void; pelaAtendente?: boolean }) {
  const quem = useEuNoPdv();
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // Uma vez na tela, o turno anterior fica: conferido o último caixa, ainda falta imprimir o fechamento.
  const [verAnteriores, setVerAnteriores] = useState(false);
  const [, setParametros] = useSearchParams();

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const lido = await pdv.estado();
      if (lido.turnosEmConferencia.length > 0) setVerAnteriores(true);
      setEstado(lido);
    } catch (falha) {
      setErro(mensagemDe(falha));
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  // O Turno do caixa guarda a aba no endereço: aqui ele abre sempre no turno.
  useEffect(() => { if (aoAbrirCaixa) setParametros({ aba: "turno" }, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro) return <Alert tone="error" role="alert">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert>;
  if (!estado || quem.carregando) return <p className="pdv-muted">Carregando…</p>;
  if (estado.turno) return <TurnoDoCaixa noAparelho />;
  const abertura = <AberturaDoTurno estado={estado} podeAbrir={quem.pode("pdv-turno", "create")} aoAbrir={aoAbrirCaixa ?? (() => void carregar())} noAparelho pelaAtendente={pelaAtendente} />;
  // Vendas encerradas não terminam o turno: contar, conferir e imprimir o fechamento continuam aqui, com ou sem turno novo.
  if (verAnteriores) return <><TurnoDoCaixa noAparelho aoMudar={() => void carregar()} />{abertura}</>;
  if (!estado.turnosFechados?.length) return abertura;
  return <>{abertura}<p className="pdvt-anteriores"><Button size="sm" variant="secondary" onClick={() => setVerAnteriores(true)}>Imprimir fechamento anterior</Button></p></>;
}
