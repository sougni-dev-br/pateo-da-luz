import { LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { EVENTO_GESTOR_NEGADO, pdv, usarGestor, type EstadoPdv, type EuDoAparelho } from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import { CadastrosDoPdv } from "./CadastrosDoPdv";
import { FiscalDoPdv } from "./fiscal/FiscalDoPdv";
import { AberturaDoTurno } from "./Pdv";
import { TurnoDoCaixa } from "./TurnoDoCaixa";
import { mensagemDe } from "./useAcao";
import { useEuNoPdv } from "./useEuNoPdv";

/** Parado tanto tempo, a gestão fecha sozinha e apaga nome e senha da memória. Tela apagada ou em segundo plano: na hora. */
export const GESTAO_PARADA_MS = 90 * 1000;

type Gestor = EuDoAparelho["gestores"][number];
type Aba = "turno" | "cadastros" | "fiscal";

/**
 * Gestão no aparelho, sem o ERP (A1 §8.1): quem administra os cadastros do PDV escolhe o nome e digita a senha do
 * PDV. Nome e senha ficam só em memória e vão em cada chamada; o servidor confere de novo a cada ação. Sair, ficar
 * parado ou ter a senha recusada apaga os dois.
 */
export function GestaoNoAparelho({ gestores, aoSair }: { gestores: Gestor[]; aoSair: () => void }) {
  const [dentro, setDentro] = useState<Gestor | null>(null);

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

  if (!dentro) return <EntradaDoGestor gestores={gestores} aoEntrar={setDentro} aoVoltar={sair} />;
  return <PainelDaGestao gestor={dentro} aoSair={sair} />;
}

function EntradaDoGestor({ gestores, aoEntrar, aoVoltar }: { gestores: Gestor[]; aoEntrar: (gestor: Gestor) => void; aoVoltar: () => void }) {
  const [escolhido, setEscolhido] = useState<Gestor | null>(null);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    if (!escolhido) return;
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

  return (
    <main className="pdv pdv-centro pdvt-tela">
      <section className="pdv-cartao pdv-abertura" aria-labelledby="pdvt-gestao-titulo">
        <h1 id="pdvt-gestao-titulo">Gestão do PDV</h1>
        <p className="pdv-muted">
          Para abrir o turno e mexer nos cadastros e no fiscal sem o ERP. Só quem administra os cadastros do PDV entra. A senha é pedida de novo
          a cada ação no servidor e esquecida ao sair, ao apagar a tela ou depois de 90 segundos parado.
        </p>
        {gestores.length === 0 && <Alert tone="warning">Ninguém com senha do PDV administra os cadastros. Peça a quem usa o ERP para dar essa permissão.</Alert>}
        {!escolhido ? (
          <div className="pdvt-nomes">
            {gestores.map((g) => (
              <button key={g.id} type="button" className="pdvt-nome" onClick={() => { setEscolhido(g); setErro(null); }}>
                <UserRound size={22} aria-hidden />
                <strong>{g.nome}</strong>
              </button>
            ))}
          </div>
        ) : (
          <form className="pdv-form" onSubmit={entrar} autoComplete="off">
            <TextField label={`Senha do PDV de ${escolhido.nome}`} type="password" inputMode="numeric" autoFocus value={senha}
              onChange={(e) => setSenha(e.target.value.replace(/\D/g, "").slice(0, 6))} />
            {erro && <Alert tone="error">{erro}</Alert>}
            <Button type="submit" disabled={enviando || senha.length !== 6}>{enviando ? "Entrando…" : "Entrar na gestão"}</Button>
            <Button type="button" variant="secondary" onClick={() => { setEscolhido(null); setSenha(""); }}>Não sou {escolhido.nome}</Button>
          </form>
        )}
        <Button variant="secondary" onClick={aoVoltar}>Voltar</Button>
      </section>
    </main>
  );
}

function PainelDaGestao({ gestor, aoSair }: { gestor: Gestor; aoSair: () => void }) {
  const [aba, setAba] = useState<Aba>("turno");
  return (
    <main className="pdv pdvt-tela">
      <header className="pdv-barra">
        <div className="pdv-barra-info">
          <strong>Gestão do PDV</strong>
          <span>sem o ERP</span>
        </div>
        <nav className="pdv-segmentos" aria-label="Gestão do PDV">
          <Button size="sm" variant={aba === "turno" ? "primary" : "secondary"} aria-pressed={aba === "turno"} onClick={() => setAba("turno")}>Turno</Button>
          <Button size="sm" variant={aba === "cadastros" ? "primary" : "secondary"} aria-pressed={aba === "cadastros"} onClick={() => setAba("cadastros")}>Cadastros</Button>
          <Button size="sm" variant={aba === "fiscal" ? "primary" : "secondary"} aria-pressed={aba === "fiscal"} onClick={() => setAba("fiscal")}>Fiscal</Button>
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
    </main>
  );
}

/** Sem turno: abrir (com liberação, se houver dia anterior por conferir). Com turno: o Turno do caixa do ERP, sem o que é só do ERP. */
function TurnoNaGestao() {
  const quem = useEuNoPdv();
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setEstado(await pdv.estado());
    } catch (falha) {
      setErro(mensagemDe(falha));
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (erro) return <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert>;
  if (!estado || quem.carregando) return <p className="pdv-muted">Carregando…</p>;
  if (!estado.turno) return <AberturaDoTurno estado={estado} podeAbrir={quem.pode("pdv-turno", "create")} aoAbrir={() => void carregar()} noAparelho />;
  return <TurnoDoCaixa noAparelho />;
}
