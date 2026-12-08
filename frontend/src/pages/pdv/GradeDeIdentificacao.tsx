import { Delete, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { aparelhoPdv, type EuDoAparelho, type Identificado } from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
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
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const tecladoRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (escolhida) tecladoRef.current?.focus(); }, [escolhida]);

  const escolher = (pessoa: EuDoAparelho["pessoas"][number] | null) => { setEscolhida(pessoa); setSenha(""); setErro(null); setAviso(null); };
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
                Ninguém com senha do PDV. Cada pessoa define a própria senha no ERP, em PDV › Turno do caixa, ou aqui com um código de cadastro de senha
                que o gestor gera em Cadastros do PDV › Pessoas e papéis. Precisa poder vender no PDV.
              </Alert>
            ) : (
              <div className="pdvt-nomes">
                {pessoas.map((p) => (
                  <button key={p.id} type="button" className="pdvt-nome" onClick={() => escolher(p)} disabled={p.bloqueada}>
                    <UserRound size={22} aria-hidden />
                    <strong>{p.nome}</strong>
                    {p.bloqueada && <small>Senha bloqueada por alguns minutos</small>}
                    {p.cadastrarSenha && <small>Cadastrar senha com o código do gestor</small>}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : escolhida.cadastrarSenha ? (
          <CadastroPorCodigo pessoa={escolhida} aoVoltar={() => escolher(null)}
            aoCadastrar={() => { escolher({ ...escolhida, cadastrarSenha: false }); setAviso("Senha cadastrada. Digite-a agora para entrar."); }} />
        ) : (
          <div className="pdv-pin pdvt-senha" onKeyDown={aoTeclar} tabIndex={-1} ref={tecladoRef}>
            <h1 id="pdvt-quem-titulo">{escolhida.nome}</h1>
            <p className="pdv-muted">Digite a sua senha do PDV.</p>
            {aviso && <Alert tone="success">{aviso}</Alert>}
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

const formatarCodigo = (valor: string) => {
  const limpo = valor.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return limpo.length > 4 ? `${limpo.slice(0, 4)}-${limpo.slice(4)}` : limpo;
};
const SO_DIGITOS = (valor: string) => valor.replace(/\D/g, "").slice(0, TAMANHO);

/**
 * Primeira senha sem o ERP (A1 §8.4): o código que o gestor gerou para ESTA pessoa e a senha nova, duas vezes.
 * Não identifica: depois a pessoa entra com a senha, como todo mundo. Código e senha ficam só aqui, em memória.
 */
function CadastroPorCodigo({ pessoa, aoCadastrar, aoVoltar }: { pessoa: EuDoAparelho["pessoas"][number]; aoCadastrar: () => void; aoVoltar: () => void }) {
  const [codigo, setCodigo] = useState("");
  const [nova, setNova] = useState("");
  const [repetida, setRepetida] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function cadastrar(e: FormEvent) {
    e.preventDefault();
    if (nova !== repetida) return setErro("As duas senhas não são iguais.");
    setEnviando(true);
    setErro(null);
    try {
      await aparelhoPdv.usarCodigoSenha(pessoa.id, codigo, nova);
      aoCadastrar();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível cadastrar a senha.");
      setNova("");
      setRepetida("");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="pdv-form pdvt-senha" onSubmit={cadastrar} autoComplete="off">
      <h1 id="pdvt-quem-titulo">{pessoa.nome}</h1>
      <p className="pdv-muted">Digite o código que o gestor gerou para você e escolha a sua senha do PDV (6 dígitos, sem sequências, repetições nem datas).</p>
      <TextField label="Código do gestor" value={codigo} onChange={(e) => setCodigo(formatarCodigo(e.target.value))} placeholder="ABCD-EF23"
        autoFocus autoCapitalize="characters" spellCheck={false} />
      <TextField label="Nova senha" type="password" inputMode="numeric" value={nova} onChange={(e) => setNova(SO_DIGITOS(e.target.value))} />
      <TextField label="Repita a nova senha" type="password" inputMode="numeric" value={repetida} onChange={(e) => setRepetida(SO_DIGITOS(e.target.value))} />
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={enviando || codigo.replace("-", "").length !== 8 || nova.length !== TAMANHO || repetida.length !== TAMANHO}>
        {enviando ? "Cadastrando…" : "Cadastrar senha"}
      </Button>
      <Button type="button" variant="secondary" onClick={aoVoltar} disabled={enviando}>Não sou {pessoa.nome}</Button>
    </form>
  );
}
