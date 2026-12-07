import { ArrowLeft, KeyRound, Lock } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { FORMAS, ROTULO_FORMA, novoClientId, pdv, type EstadoPdv, type Forma, type ResumoDoTurno, type SessaoAberta } from "../../api/pdv";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { centavos, emTexto, reais } from "../../lib/dinheiro";
import { hasPermission } from "../../lib/permissions";
import "./pdv.css";
import { useAcao } from "./useAcao";

/** Diferença ao vivo da contagem: contado − esperado, em centavos. Campo vazio ou inválido → null. */
export function diferencaDaContagem(esperado: string, contado: string): number | null {
  if (!contado.trim()) return null;
  const c = centavos(contado);
  return Number.isNaN(c) ? null : c - centavos(esperado);
}

const tomDaDiferenca = (d: number | null) => (d === null ? "" : d === 0 ? "pdv-ok" : d > 0 ? "pdv-sobra" : "pdv-falta");

export function TurnoDoCaixa() {
  const { user } = useSession();
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const [resumo, setResumo] = useState<ResumoDoTurno | null>(null);
  const { erro, rodar } = useAcao();
  const pode = { fechar: hasPermission(user, "pdv-turno", "approve"), movimentar: hasPermission(user, "pdv-turno", "create") };

  const carregar = useCallback(() => rodar(async () => {
    const e = await pdv.estado();
    setEstado(e);
    setResumo(e.turno ? await pdv.resumoDoTurno(e.turno.id) : null);
  }), [rodar]);
  useEffect(() => { void carregar(); }, [carregar]);

  return (
    <div className="pdv pdv-turno">
      <header className="pdv-barra">
        <Link className="pdv-link" to="/pdv"><ArrowLeft size={16} aria-hidden /> Voltar ao PDV</Link>
        <h1>Turno do caixa</h1>
      </header>
      {erro && <Alert tone="error">{erro}</Alert>}
      {estado && !estado.turno && <EmptyState title="Nenhum turno aberto" description="Abra o turno na tela do PDV." />}
      {resumo && (
        <div className="pdv-turno-grade">
          <ResumoDoCaixa resumo={resumo} />
          {resumo.turno.status === "ABERTO" && pode.movimentar && <Movimento turnoId={resumo.turno.id} aoSalvar={carregar} />}
          {resumo.turno.status === "ABERTO" && pode.fechar && <SessoesAbertas />}
          {resumo.turno.status === "ABERTO" && pode.fechar && <FechamentoDoTurno resumo={resumo} aoFechar={setResumo} />}
        </div>
      )}
      <MeuPin />
    </div>
  );
}

function ResumoDoCaixa({ resumo }: { resumo: ResumoDoTurno }) {
  return (
    <section className="pdv-cartao" aria-labelledby="pdv-resumo-titulo">
      <h2 id="pdv-resumo-titulo">{resumo.turno.numero}º turno · {resumo.turno.status === "ABERTO" ? "aberto" : "fechado"}</h2>
      <dl className="pdv-totais">
        <div><dt>Fundo de troco</dt><dd>{reais(resumo.turno.fundoTroco)}</dd></div>
        <div><dt>Vendido</dt><dd>{reais(resumo.totalVendido)}</dd></div>
        <div><dt>Contas fechadas · abertas</dt><dd>{resumo.pedidosFechados} · {resumo.pedidosAbertos}</dd></div>
        <div><dt>Troco dado</dt><dd>{reais(resumo.trocoTotal)}</dd></div>
        <div><dt>Suprimentos</dt><dd>{reais(resumo.suprimentos)}</dd></div>
        <div><dt>Sangrias</dt><dd>− {reais(resumo.sangrias)}</dd></div>
      </dl>
      <h3 className="pdv-subtitulo">Esperado por forma</h3>
      <dl className="pdv-totais">
        {FORMAS.filter((f) => centavos(resumo.esperado[f] ?? "0") !== 0).map((f) => <div key={f}><dt>{ROTULO_FORMA[f]}</dt><dd>{reais(resumo.esperado[f])}</dd></div>)}
      </dl>
      {resumo.movimentos.length > 0 && (
        <>
          <h3 className="pdv-subtitulo">Sangrias e suprimentos</h3>
          <ul className="pdv-lista-simples">
            {resumo.movimentos.map((m) => (
              <li key={m.id}>
                <span>{m.tipo === "SANGRIA" ? "Sangria" : "Suprimento"} · {new Date(m.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })} · {m.motivo}</span>
                <strong>{m.tipo === "SANGRIA" ? "− " : ""}{reais(m.valor)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {resumo.contagens.length > 0 && (
        <>
          <h3 className="pdv-subtitulo">Contagem do fechamento</h3>
          <ul className="pdv-lista-simples">
            {resumo.contagens.map((c) => (
              <li key={c.forma}>
                <span>{ROTULO_FORMA[c.forma]}: esperado {reais(c.esperado)}, contado {reais(c.contado)}</span>
                <strong className={tomDaDiferenca(centavos(c.diferenca))}>{reais(c.diferenca)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** Terminal preso por sessão esquecida: quem confere o caixa encerra, com motivo, e isso fica na trilha. */
function SessoesAbertas() {
  const { user } = useSession();
  const [sessoes, setSessoes] = useState<SessaoAberta[] | null>(null);
  const [encerrando, setEncerrando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => setSessoes(await pdv.sessoesAbertas())), [rodar]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function encerrar(e: FormEvent<HTMLFormElement>, sessao: SessaoAberta) {
    e.preventDefault();
    const daPropriaPessoa = sessao.operadorId === user?.id;
    if (!daPropriaPessoa && motivo.trim().length < 3) return setErro("Informe o motivo (pelo menos 3 letras).");
    const ok = await rodar(() => pdv.encerrarSessao(sessao.id, daPropriaPessoa ? undefined : motivo.trim()));
    if (ok !== null) { setEncerrando(null); setMotivo(""); void carregar(); }
  }

  return (
    <section className="pdv-cartao" aria-labelledby="pdv-sessoes-titulo">
      <h2 id="pdv-sessoes-titulo">Terminais em uso</h2>
      {sessoes === null && !erro && <p className="pdv-muted">Carregando…</p>}
      {sessoes?.length === 0 && <p className="pdv-muted">Nenhum terminal em uso neste turno.</p>}
      {sessoes && sessoes.length > 0 && (
        <ul className="pdv-lista-simples">
          {sessoes.map((s) => (
            <li key={s.id}>
              {encerrando === s.id ? (
                <form className="pdv-form" onSubmit={(e) => void encerrar(e, s)}>
                  <span>{s.terminal} · {s.operador}</span>
                  {s.operadorId !== user?.id && (
                    <TextField label="Motivo" value={motivo} maxLength={200} autoFocus onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: aparelho esquecido ligado" />
                  )}
                  <div className="pdv-acoes">
                    <Button variant="secondary" type="button" onClick={() => { setEncerrando(null); setMotivo(""); setErro(null); }}>Cancelar</Button>
                    <Button type="submit" disabled={ocupado}>Encerrar sessão</Button>
                  </div>
                </form>
              ) : (
                <>
                  <span>{s.terminal} · {s.operador} · desde {hora(s.abertaEm)}</span>
                  <Button variant="secondary" size="sm" onClick={() => { setEncerrando(s.id); setMotivo(""); setErro(null); }}>Encerrar</Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {erro && <Alert tone="error">{erro}</Alert>}
    </section>
  );
}

function Movimento({ turnoId, aoSalvar }: { turnoId: string; aoSalvar: () => void }) {
  const [tipo, setTipo] = useState<"SANGRIA" | "SUPRIMENTO">("SANGRIA");
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  // Mesmo clientId até dar certo: tentar de novo depois de erro de rede não registra duas sangrias.
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const c = centavos(valor);
    if (Number.isNaN(c) || c <= 0) return setErro("Informe o valor em reais, por exemplo 100,00.");
    if (motivo.trim().length < 3) return setErro("Informe o motivo.");
    const ok = await rodar(() => pdv.movimento(clientId, turnoId, tipo, emTexto(c), motivo.trim()));
    if (ok !== null) { setValor(""); setMotivo(""); setClientId(novoClientId()); aoSalvar(); }
  }

  return (
    <form className="pdv-cartao pdv-form" onSubmit={salvar} aria-labelledby="pdv-mov-titulo">
      <h2 id="pdv-mov-titulo">Sangria ou suprimento</h2>
      <fieldset className="pdv-segmentos">
        <legend>Tipo</legend>
        <label className={tipo === "SANGRIA" ? "ativo" : ""}><input type="radio" name="pdv-mov" checked={tipo === "SANGRIA"} onChange={() => setTipo("SANGRIA")} /> Sangria (tira)</label>
        <label className={tipo === "SUPRIMENTO" ? "ativo" : ""}><input type="radio" name="pdv-mov" checked={tipo === "SUPRIMENTO"} onChange={() => setTipo("SUPRIMENTO")} /> Suprimento (põe)</label>
      </fieldset>
      <TextField label="Valor (R$)" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
      <TextField label="Motivo" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: depósito no cofre" />
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={ocupado}>Registrar</Button>
    </form>
  );
}

function FechamentoDoTurno({ resumo, aoFechar }: { resumo: ResumoDoTurno; aoFechar: (fechado: ResumoDoTurno) => void }) {
  const [contado, setContado] = useState<Partial<Record<Forma, string>>>({});
  const [observacao, setObservacao] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();
  const formas = FORMAS.filter((f) => f === "DINHEIRO" || centavos(resumo.esperado[f] ?? "0") !== 0);
  const total = formas.reduce((s, f) => s + (diferencaDaContagem(resumo.esperado[f] ?? "0", contado[f] ?? "") ?? 0), 0);

  async function fechar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (resumo.pedidosAbertos > 0) return setErro(`Há ${resumo.pedidosAbertos} conta(s) aberta(s). Feche ou cancele antes de fechar o turno.`);
    const faltando = formas.filter((f) => !(contado[f] ?? "").trim());
    if (faltando.length) return setErro(`Conte também: ${faltando.map((f) => ROTULO_FORMA[f]).join(", ")}.`);
    const invalida = formas.find((f) => Number.isNaN(centavos(contado[f] ?? "")));
    if (invalida) return setErro(`Valor inválido em ${ROTULO_FORMA[invalida]}.`);
    if (!window.confirm(`Fechar o ${resumo.turno.numero}º turno? Depois de fechado não aceita vendas.`)) return;
    const ok = await rodar(() => pdv.fecharTurno(resumo.turno.id, formas.map((f) => ({ forma: f, contado: emTexto(centavos(contado[f] ?? "0")) })), observacao.trim() || undefined));
    // Mostra o resultado gravado (esperado, contado e diferença) em vez de recarregar uma tela sem turno.
    if (ok) aoFechar(ok);
  }

  return (
    <form className="pdv-cartao pdv-form" onSubmit={fechar} aria-labelledby="pdv-fechar-titulo">
      <h2 id="pdv-fechar-titulo"><Lock size={16} aria-hidden /> Fechar o turno</h2>
      <p className="pdv-muted">Conte a gaveta e os comprovantes. A diferença aparece enquanto você digita.</p>
      <div className="pdv-contagem">
        {formas.map((f) => {
          const d = diferencaDaContagem(resumo.esperado[f] ?? "0", contado[f] ?? "");
          return (
            <div key={f} className="pdv-contagem-linha">
              <TextField label={`${ROTULO_FORMA[f]} contado (R$)`} inputMode="decimal" value={contado[f] ?? ""} placeholder="0,00"
                onChange={(e) => setContado((atual) => ({ ...atual, [f]: e.target.value }))} hint={`Esperado: ${reais(resumo.esperado[f] ?? "0")}`} />
              <output className={`pdv-diferenca ${tomDaDiferenca(d)}`} aria-live="polite">{d === null ? "—" : `${d > 0 ? "+" : ""}${reais(d)}`}</output>
            </div>
          );
        })}
      </div>
      <p className="pdv-diferenca-total">Diferença total: <strong className={tomDaDiferenca(total)}>{reais(total)}</strong></p>
      <TextField label="Observação (opcional)" value={observacao} maxLength={500} onChange={(e) => setObservacao(e.target.value)} />
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={ocupado}>{ocupado ? "Fechando…" : "Fechar o turno"}</Button>
    </form>
  );
}

function MeuPin() {
  const [info, setInfo] = useState<{ cadastrado: boolean; atualizadoEm: string | null; podeSupervisionar: boolean } | null>(null);
  const [pin, setPin] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [salvo, setSalvo] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();
  useEffect(() => { void rodar(async () => setInfo(await pdv.meuPin())); }, [rodar]);

  if (!info?.podeSupervisionar) return null;

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSalvo(false);
    if (!/^\d{6}$/.test(pin)) return setErro("O PIN tem 6 dígitos.");
    if (pin !== confirmacao) return setErro("A confirmação não bate com o PIN.");
    const ok = await rodar(() => pdv.definirPin(pin));
    setPin(""); setConfirmacao("");
    if (ok !== null) { setSalvo(true); setInfo(await pdv.meuPin()); }
  }

  return (
    <form className="pdv-cartao pdv-form pdv-meu-pin" onSubmit={salvar} aria-labelledby="pdv-pin-titulo" autoComplete="off">
      <h2 id="pdv-pin-titulo"><KeyRound size={16} aria-hidden /> Meu PIN de supervisor</h2>
      <p className="pdv-muted">{info.cadastrado ? `Cadastrado${info.atualizadoEm ? ` em ${new Date(info.atualizadoEm).toLocaleDateString("pt-BR")}` : ""}. Digite um novo para trocar.` : "Você ainda não tem PIN. Sem ele, não autoriza descontos e cancelamentos."}</p>
      <div className="pdv-linha-campos">
        <TextField label="Novo PIN (6 dígitos)" type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        <TextField label="Repita o PIN" type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value.replace(/\D/g, ""))} />
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      {salvo && <Alert tone="success">PIN salvo.</Alert>}
      <Button type="submit" disabled={ocupado}>Salvar PIN</Button>
    </form>
  );
}
