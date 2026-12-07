import { Delete, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { aparelhoPdv, type EuDoAparelho, type Identificado } from "../../api/pdv";
import { Alert, Button } from "../../design-system";
import "./pdv-terminal.css";

const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const TAMANHO = 6;

type Props = {
  pessoas: EuDoAparelho["pessoas"];
  aoIdentificar: (quem: Identificado) => void;
  /** Sobre a tela de atendimento (a janela venceu): o rascunho continua lá embaixo. */
  sobreposta?: boolean;
};

/**
 * "Quem está lançando?": a pessoa toca no próprio nome e digita a senha do PDV (6 dígitos).
 * A senha fica só aqui, em memória, e é apagada ao errar, ao trocar de nome e ao entrar.
 */
export function GradeDeIdentificacao({ pessoas, aoIdentificar, sobreposta = false }: Props) {
  const [escolhida, setEscolhida] = useState<EuDoAparelho["pessoas"][number] | null>(null);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const tecladoRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (escolhida) tecladoRef.current?.focus(); }, [escolhida]);

  const escolher = (pessoa: EuDoAparelho["pessoas"][number] | null) => { setEscolhida(pessoa); setSenha(""); setErro(null); };
  const digitar = (tecla: string) => setSenha((atual) => (atual.length < TAMANHO ? atual + tecla : atual));
  const apagar = () => setSenha((atual) => atual.slice(0, -1));

  async function entrar(digitada = senha) {
    if (!escolhida || digitada.length !== TAMANHO || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      aoIdentificar(await aparelhoPdv.identificar(escolhida.id, digitada));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setSenha("");
      setEnviando(false);
    }
  }

  // Ao completar 6 dígitos, entra sem precisar de outro toque.
  useEffect(() => { if (senha.length === TAMANHO) void entrar(senha); }, [senha]); // eslint-disable-line react-hooks/exhaustive-deps

  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (/^\d$/.test(e.key)) { e.preventDefault(); digitar(e.key); }
    else if (e.key === "Backspace") { e.preventDefault(); apagar(); }
    else if (e.key === "Escape") { e.preventDefault(); escolher(null); }
  };

  return (
    <div className={sobreposta ? "pdvt-sobreposta" : "pdv pdv-centro"} role={sobreposta ? "dialog" : undefined} aria-modal={sobreposta || undefined} aria-labelledby="pdvt-quem-titulo">
      <section className="pdv-cartao pdvt-grade">
        {!escolhida ? (
          <>
            <h1 id="pdvt-quem-titulo">Quem está lançando?</h1>
            {sobreposta && <p className="pdv-muted">O que estava na tela continua aqui. Identifique-se para seguir.</p>}
            {pessoas.length === 0 ? (
              <Alert tone="warning">
                Ninguém com senha do PDV. Cada pessoa define a própria senha no ERP, em PDV › Turno do caixa, e precisa da permissão “PDV: vender”.
              </Alert>
            ) : (
              <div className="pdvt-nomes">
                {pessoas.map((p) => (
                  <button key={p.id} type="button" className="pdvt-nome" onClick={() => escolher(p)} disabled={p.bloqueada}>
                    <UserRound size={22} aria-hidden />
                    <strong>{p.nome}</strong>
                    {p.bloqueada && <small>Senha bloqueada por alguns minutos</small>}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="pdv-pin pdvt-senha" onKeyDown={aoTeclar} tabIndex={-1} ref={tecladoRef}>
            <h1 id="pdvt-quem-titulo">{escolhida.nome}</h1>
            <p className="pdv-muted">Digite a sua senha do PDV.</p>
            <div className="pdv-pin-visor" role="status" aria-label={`${senha.length} de ${TAMANHO} dígitos digitados`}>
              {Array.from({ length: TAMANHO }, (_v, i) => <span key={i} className={i < senha.length ? "cheio" : ""} />)}
            </div>
            {erro && <Alert tone="error">{erro}</Alert>}
            <div className="pdv-pin-teclado">
              {TECLAS.map((t) => <button key={t} type="button" onClick={() => digitar(t)} disabled={enviando}>{t}</button>)}
              <button type="button" className="pdv-pin-apagar" onClick={apagar} disabled={enviando} aria-label="Apagar dígito"><Delete size={18} aria-hidden /></button>
              <button type="button" onClick={() => digitar("0")} disabled={enviando}>0</button>
              <span aria-hidden />
            </div>
            <Button variant="secondary" onClick={() => escolher(null)} disabled={enviando}>Não sou {escolhida.nome}</Button>
          </div>
        )}
      </section>
    </div>
  );
}
