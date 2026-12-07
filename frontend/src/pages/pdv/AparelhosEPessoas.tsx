import { useCallback, useEffect, useState, type FormEvent } from "react";

import { pdv, type AparelhoPareado, type CadastrosDoPdv as Dados, type PessoaDoPdv } from "../../api/pdv";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { useAcao } from "./useAcao";

const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "nunca");

/** Pede o motivo antes de uma ação que fica no histórico (revogar, bloquear, zerar). */
function PedirMotivo({ titulo, rotulo, aoConfirmar, aoCancelar }: { titulo: string; rotulo: string; aoConfirmar: (motivo: string) => Promise<unknown>; aoCancelar: () => void }) {
  const [motivo, setMotivo] = useState("");
  const { ocupado, erro, rodar } = useAcao();
  async function confirmar(e: FormEvent) {
    e.preventDefault();
    const ok = await rodar(() => aoConfirmar(motivo.trim()));
    if (ok !== null) aoCancelar();
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={confirmar} aria-label={titulo}>
      <h3>{titulo}</h3>
      <TextField label="Motivo" value={motivo} maxLength={200} autoFocus onChange={(e) => setMotivo(e.target.value)} hint="Fica no histórico do PDV." />
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoCancelar}>Cancelar</Button>
        <Button type="submit" variant="danger" disabled={ocupado || motivo.trim().length < 3}>{ocupado ? "Salvando…" : rotulo}</Button>
      </div>
    </form>
  );
}

/** Aparelhos pareados (PC do salão, celulares) e o código de pareamento por terminal. */
export function Aparelhos({ terminais, podeGerir }: { terminais: Dados["terminais"]; podeGerir: boolean }) {
  const [lista, setLista] = useState<AparelhoPareado[] | null>(null);
  const [codigo, setCodigo] = useState<{ codigo: string; expiraEm: string; terminal: string } | null>(null);
  const [revogando, setRevogando] = useState<AparelhoPareado | null>(null);
  const { ocupado, erro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => setLista(await pdv.aparelhos())), [rodar]);
  useEffect(() => { if (podeGerir) void carregar(); }, [carregar, podeGerir]);

  if (!podeGerir) return <Alert tone="info">Só quem administra os cadastros do PDV vê e pareia aparelhos.</Alert>;

  const ativos = terminais.filter((t) => t.ativo);
  const gerar = (terminalId: string) => rodar(async () => setCodigo(await pdv.gerarPareamento(terminalId)));

  return (
    <section className="pdv-cad">
      <div className="pdv-cad-topo"><h2>Aparelhos</h2></div>
      <p className="pdv-muted">
        Para ligar um aparelho, abra <strong>/pdv-terminal</strong> nele e digite o código gerado aqui. O aparelho fica conectado até ser revogado;
        quem lança se identifica com nome e senha do PDV.
      </p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {codigo && (
        <div className="pdv-cartao pdv-form" role="status">
          <h3>Código para {codigo.terminal}</h3>
          <p className="pdv-codigo-pareamento"><strong>{codigo.codigo}</strong></p>
          <p className="pdv-muted">Vale até {quando(codigo.expiraEm)}, uma vez só. Gerar outro cancela este.</p>
          <div className="pdv-acoes"><Button variant="secondary" onClick={() => setCodigo(null)}>Fechar</Button></div>
        </div>
      )}
      {ativos.length === 0
        ? <EmptyState title="Nenhum terminal ativo" description="Cadastre um terminal na aba Terminais antes de parear." />
        : (
          <div className="pdv-acoes pdv-acoes-esquerda">
            {ativos.map((t) => <Button key={t.id} size="sm" variant="secondary" disabled={ocupado} onClick={() => void gerar(t.id)}>Parear em {t.nome}</Button>)}
          </div>
        )}
      {revogando && (
        <PedirMotivo titulo={`Revogar ${revogando.nome}`} rotulo="Revogar" aoCancelar={() => setRevogando(null)}
          aoConfirmar={async (motivo) => { await pdv.revogarAparelho(revogando.id, motivo); await carregar(); return true; }} />
      )}
      {lista && lista.length === 0 && <EmptyState title="Nenhum aparelho pareado" description="Gere um código acima e digite no aparelho." />}
      {lista && lista.length > 0 && (
        <ul className="pdv-cad-lista">
          {lista.map((a) => (
            <li key={a.id} className={a.revogadoEm ? "pdv-inativo" : ""}>
              <div>
                <strong>{a.nome}</strong>
                <small>
                  {a.terminal} · pareado em {quando(a.pareadoEm)} · último uso {quando(a.ultimoUsoEm)}
                  {a.revogadoEm ? ` · revogado em ${quando(a.revogadoEm)} (${a.motivoRevogacao ?? ""})` : ""}
                </small>
              </div>
              {!a.revogadoEm && <Button size="sm" variant="secondary" onClick={() => setRevogando(a)}>Revogar</Button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const SITUACAO: Record<PessoaDoPdv["senha"], string> = {
  SEM_SENHA: "sem senha",
  ATIVA: "senha ativa",
  BLOQUEADA_POR_ERROS: "bloqueada por erros",
  BLOQUEADA_PELO_GESTOR: "bloqueada pelo gestor",
};
const ACOES = { liberar: "Liberar", bloquear: "Bloquear", zerar: "Zerar" } as const;
type AcaoSenha = keyof typeof ACOES;

/** Quem vende e supervisiona no PDV, e a situação da senha de cada um. O gestor libera, bloqueia ou zera. */
export function PessoasDoPdv({ podeGerir }: { podeGerir: boolean }) {
  const [lista, setLista] = useState<PessoaDoPdv[] | null>(null);
  const [acao, setAcao] = useState<{ pessoa: PessoaDoPdv; acao: AcaoSenha } | null>(null);
  const { erro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => setLista(await pdv.pessoasDoPdv())), [rodar]);
  useEffect(() => { if (podeGerir) void carregar(); }, [carregar, podeGerir]);

  if (!podeGerir) return <Alert tone="info">Só quem administra os cadastros do PDV vê as senhas da equipe.</Alert>;

  const acoesDe = (p: PessoaDoPdv): AcaoSenha[] => {
    if (p.senha === "SEM_SENHA") return [];
    if (p.senha === "ATIVA") return ["bloquear", "zerar"];
    return ["liberar", "zerar"];
  };

  return (
    <section className="pdv-cad">
      <div className="pdv-cad-topo"><h2>Pessoas do PDV</h2></div>
      <p className="pdv-muted">
        Cada pessoa define a própria senha (6 dígitos) em PDV › Turno do caixa. Zerar apaga a senha: a pessoa cadastra outra.
        Ninguém, nem o gestor, vê a senha.
      </p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {acao && (
        <PedirMotivo titulo={`${ACOES[acao.acao]} a senha de ${acao.pessoa.nome}`} rotulo={ACOES[acao.acao]} aoCancelar={() => setAcao(null)}
          aoConfirmar={async (motivo) => { await pdv.gerirSenha(acao.pessoa.id, acao.acao, motivo); await carregar(); return true; }} />
      )}
      {lista && lista.length === 0 && <EmptyState title="Ninguém com acesso ao PDV" description="Dê a permissão “PDV: vender” em Usuários." />}
      {lista && lista.length > 0 && (
        <ul className="pdv-cad-lista">
          {lista.map((p) => (
            <li key={p.id} className={p.senha === "ATIVA" ? "" : "pdv-inativo"}>
              <div>
                <strong>{p.nome}</strong>
                <small>
                  {[p.vende && "vende", p.supervisiona && "supervisiona"].filter(Boolean).join(" e ")} · {SITUACAO[p.senha]}
                  {p.senhaDefinidaEm ? ` · definida em ${quando(p.senhaDefinidaEm)}` : ""}
                </small>
              </div>
              <div className="pdv-acoes">
                {acoesDe(p).map((a) => <Button key={a} size="sm" variant="secondary" onClick={() => setAcao({ pessoa: p, acao: a })}>{ACOES[a]}</Button>)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
