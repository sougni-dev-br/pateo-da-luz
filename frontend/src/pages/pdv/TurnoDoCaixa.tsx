import { ArrowLeft, Lock } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { FORMAS, ROTULO_FORMA, pdv, type CaixasDoTurno as ListaDeCaixas, type EstadoPdv, type ResumoDoTurno, type SessaoAberta } from "../../api/pdv";
import { Alert, Button, EmptyState, Tabs, TextField, abaDoPainel, idDoPainel } from "../../design-system";
import { reais } from "../../lib/dinheiro";
import "./pdv.css";
import { CaixasDoTurno, Movimento } from "./CaixasDoTurno";
import { MinhaSenhaDoPdv } from "./MinhaSenhaDoPdv";
import { CuponsDoDia } from "./CuponsDoDia";
import { Rastreabilidade } from "./Rastreabilidade";
import { ResumosEnviados } from "./ResumosEnviados";
import { useAcao } from "./useAcao";
import { AvisoDoEu } from "./AvisoDoEu";
import { useEuNoPdv } from "./useEuNoPdv";

export { diferencaDaContagem } from "./CaixasDoTurno";

const STATUS = { ABERTO: "vendendo", EM_CONFERENCIA: "vendas encerradas, em conferência", FECHADO: "fechado" } as const;
const dataCurta = (dia: string) => dia.split("-").reverse().slice(0, 2).join("/");

const ABAS = [
  { value: "turno", label: "Turno atual" },
  { value: "cupons", label: "Cupons" },
  { value: "resumos", label: "Resumos enviados" },
  { value: "rastreabilidade", label: "Rastreabilidade" },
] as const;
type Aba = (typeof ABAS)[number]["value"];

/** `noAparelho`: na gestão do aparelho, sem as partes que só existem no ERP (atalhos, sessões de terminal do ERP, senha própria e CSV). */
export function TurnoDoCaixa({ noAparelho = false, aoMudar }: { noAparelho?: boolean; aoMudar?: () => void } = {}) {
  const quem = useEuNoPdv();
  const navegar = useNavigate();
  const [parametros, setParametros] = useSearchParams();
  const aba = (ABAS.some((a) => a.value === parametros.get("aba")) ? parametros.get("aba") : "turno") as Aba;
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [resumo, setResumo] = useState<ResumoDoTurno | null>(null);
  const [caixas, setCaixas] = useState<ListaDeCaixas | null>(null);
  const { erro, rodar } = useAcao();
  const pode = { conferir: quem.pode("pdv-turno", "approve"), movimentar: quem.pode("pdv-turno", "create") };
  // As ações dependem de quem é a pessoa no PDV: id da pessoa (não da conta do ERP) e as permissões dela.
  const euId = quem.eu?.pessoa.id ?? null;

  const carregar = useCallback(() => rodar(async () => {
    const e = await pdv.estado();
    setEstado(e);
    // O turno que está na tela continua nela depois de fechar: é quando o fechamento pode ser impresso.
    const opcoes = [...(e.turno ? [e.turno.id] : []), ...e.turnosEmConferencia.map((t) => t.id), ...(e.turnosFechados ?? []).map((t) => t.id)];
    const turnoId = escolhido && opcoes.includes(escolhido) ? escolhido : opcoes[0] ?? null;
    setEscolhido(turnoId);
    if (!turnoId) { setResumo(null); setCaixas(null); return; }
    const [r, c] = await Promise.all([pdv.resumoDoTurno(turnoId), pdv.caixas(turnoId)]);
    setResumo(r);
    setCaixas(c);
  }), [rodar, escolhido]);
  useEffect(() => { void carregar(); }, [carregar]);
  // Quem mostra esta tela junto de outra (a abertura, no aparelho) precisa saber que os caixas mudaram.
  const mudou = () => { void carregar(); aoMudar?.(); };

  const emAndamento = (estado?.turno ? 1 : 0) + (estado?.turnosEmConferencia.length ?? 0);
  const turnos = estado ? [
    ...(estado.turno ? [{ ...estado.turno, situacao: "vendendo" }] : []),
    ...estado.turnosEmConferencia.map((t) => ({ ...t, situacao: "em conferência" })),
    ...(estado.turnosFechados ?? []).map((t) => ({ ...t, situacao: "fechado" })),
  ] : [];
  const aberto = resumo?.turno.status === "ABERTO";
  const diaPronto = estado !== null || erro !== null;
  const diaDoTurno = estado?.turno?.dataOperacional;

  if (quem.erro) return <div className="pdv pdv-turno"><AvisoDoEu erro={quem.erro} aoTentarDeNovo={() => void quem.recarregar()} /></div>;

  return (
    <div className="pdv pdv-turno">
      <header className="pdv-barra">
        {!noAparelho && <Link className="pdv-link" to="/pdv"><ArrowLeft size={16} aria-hidden /> Voltar ao PDV</Link>}
        <h1>Turno do caixa</h1>
      </header>
      <Tabs tabs={[...ABAS]} value={aba} onChange={(v) => setParametros({ aba: v })} idBase="pdv-turno" aria-label="Turno do caixa" />
      <div id={idDoPainel("pdv-turno")} role="tabpanel" aria-labelledby={abaDoPainel("pdv-turno", aba)} className="pdv-cad-painel">
      {/* As abas do dia esperam o estado do turno para abrir no dia operacional dele; se a consulta falhar, abrem em hoje. */}
      {aba === "cupons" && diaPronto && <CuponsDoDia diaDoTurno={diaDoTurno} podeReenviar={pode.movimentar} podeBaixarXml={!noAparelho && quem.pode("pdv-fiscal", "approve")}
        podeCancelar={!noAparelho && quem.pode("pdv-fiscal", "approve")}
        aoAbrirConta={!noAparelho && quem.pode("pdv", "create") ? (pedidoId) => navegar(`/pdv/vender?conta=${pedidoId}`) : undefined} />}
      {aba === "resumos" && diaPronto && <ResumosEnviados podeReenviar={pode.conferir} diaDoTurno={diaDoTurno} />}
      {aba === "rastreabilidade" && diaPronto && <Rastreabilidade diaDoTurno={diaDoTurno} semCsv={noAparelho} />}
      {aba === "turno" && <>
      {erro && <Alert tone="error">{erro}</Alert>}
      {estado && emAndamento === 0 && <EmptyState title="Nenhum turno aberto nem em conferência" description={noAparelho ? "Os últimos fechados continuam aqui para imprimir o fechamento." : "Abra o turno na tela do PDV. Os últimos fechados continuam aqui para imprimir o fechamento."} />}
      {turnos.length > 1 && (
        <fieldset className="pdv-segmentos">
          <legend>Turno</legend>
          {turnos.map((t) => (
            <label key={t.id} className={escolhido === t.id ? "ativo" : ""}>
              <input type="radio" name="pdv-turno" checked={escolhido === t.id} onChange={() => setEscolhido(t.id)} />
              {t.numero}º turno de {dataCurta(t.dataOperacional)} · {t.situacao}
            </label>
          ))}
        </fieldset>
      )}
      {quem.carregando && <p className="pdv-muted">Carregando…</p>}
      {!quem.carregando && resumo && caixas && (
        <div className="pdv-turno-grade">
          <ResumoDoCaixa resumo={resumo} />
          {resumo.turno.abertura?.aguardaConfirmacao && <ConfirmarAbertura resumo={resumo} podeConfirmar={pode.conferir} aoConfirmar={mudou} />}
          <CaixasDoTurno lista={caixas} euId={euId} podeEntregar={pode.movimentar} pedeSenha={noAparelho} aoMudar={mudou} />
          {aberto && pode.movimentar && <Movimento turnoId={resumo.turno.id} caixas={caixas} aoSalvar={carregar} />}
          {aberto && pode.conferir && !noAparelho && <SessoesAbertas euId={euId} />}
          {aberto && (pode.conferir || (pode.movimentar && euId !== null && resumo.turno.abertura?.abertoPorId === euId && caixas?.quemFechaOCaixa !== "SEPARADO")) && <EncerrarVendas resumo={resumo} aoEncerrar={carregar} />}
        </div>
      )}
      {!noAparelho && <MinhaSenhaDoPdv />}
      </>}
      </div>
    </div>
  );
}

/** Turno aberto pelo atendente com "o gestor confirma depois": fica sinalizado até outra pessoa que confere caixa conferir o fundo de troco. */
function ConfirmarAbertura({ resumo, podeConfirmar, aoConfirmar }: { resumo: ResumoDoTurno; podeConfirmar: boolean; aoConfirmar: () => void }) {
  const { ocupado, erro, rodar } = useAcao();
  const quemAbriu = resumo.turno.abertura?.abertoPor ?? "um atendente";
  async function confirmar() {
    const ok = await rodar(() => pdv.confirmarTurno(resumo.turno.id));
    if (ok) aoConfirmar();
  }
  return (
    <section className="pdv-cartao" aria-labelledby="pdv-confirmar-titulo">
      <h2 id="pdv-confirmar-titulo">Turno aguardando confirmação</h2>
      <Alert tone="warning">Aberto por {quemAbriu} sem o gestor. Isso não trava a operação: confira o fundo de troco na gaveta e confirme para tirar o aviso, agora ou depois do fechamento. Quem abriu não confirma o próprio turno.</Alert>
      {erro && <Alert tone="error" role="alert">{erro}</Alert>}
      {podeConfirmar
        ? <Button onClick={() => void confirmar()} disabled={ocupado}>{ocupado ? "Confirmando…" : "Confirmar o turno"}</Button>
        : <p className="pdv-muted">Quem confere o caixa confirma. Chame o gestor.</p>}
    </section>
  );
}

function ResumoDoCaixa({ resumo }: { resumo: ResumoDoTurno }) {
  const { porForma } = resumo;
  return (
    <section className="pdv-cartao" aria-labelledby="pdv-resumo-titulo">
      <h2 id="pdv-resumo-titulo">{resumo.turno.numero}º turno de {dataCurta(resumo.turno.dataOperacional)} · {STATUS[resumo.turno.status]}</h2>
      {resumo.turno.abertura?.regra === "ATENDENTE_CONFIRMA" && resumo.turno.abertura.confirmadoEm && <p className="pdv-muted">Aberto por {resumo.turno.abertura.abertoPor}, confirmado por {resumo.turno.abertura.confirmadoPor}.</p>}
      {resumo.turno.liberadoComDiaAberto && <Alert tone="warning">Aberto com turno de dia anterior por conferir. Motivo: {resumo.turno.motivoLiberacao}</Alert>}
      <dl className="pdv-totais">
        {resumo.totalVendido !== null && <div><dt>Vendido (contas fechadas)</dt><dd>{reais(resumo.totalVendido)}</dd></div>}
        <div><dt>Contas fechadas · abertas</dt><dd>{resumo.pedidosFechados} · {resumo.pedidosAbertos}</dd></div>
        <div><dt>Caixas abertos</dt><dd>{resumo.caixasAbertos}</dd></div>
      </dl>
      {resumo.valoresOcultos && <p className="pdv-muted">Total vendido e sangrias aparecem para quem confere, ou para todos depois que os caixas forem entregues.</p>}
      {porForma ? (
        <>
          <h3 className="pdv-subtitulo">Recebido por forma</h3>
          <dl className="pdv-totais">
            {FORMAS.filter((f) => porForma.vendasPorForma[f]).map((f) => <div key={f}><dt>{ROTULO_FORMA[f]}</dt><dd>{reais(porForma.vendasPorForma[f])}</dd></div>)}
            <div><dt>Troco dado</dt><dd>− {reais(porForma.troco)}</dd></div>
          </dl>
        </>
      ) : (
        <p className="pdv-muted">O recebido por forma aparece para quem confere depois que todos os caixas forem entregues.</p>
      )}
      {resumo.movimentos.length > 0 && (
        <>
          <h3 className="pdv-subtitulo">Sangrias e suprimentos</h3>
          <ul className="pdv-lista-simples">
            {resumo.movimentos.map((m) => (
              <li key={m.id}>
                <span>{m.tipo === "SANGRIA" ? "Sangria" : "Suprimento"} · {hora(m.em)} · {m.motivo}</span>
                <strong>{m.tipo === "SANGRIA" ? "− " : ""}{reais(m.valor)}</strong>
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
function SessoesAbertas({ euId }: { euId: string | null }) {
  const [sessoes, setSessoes] = useState<SessaoAberta[] | null>(null);
  const [encerrando, setEncerrando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => setSessoes(await pdv.sessoesAbertas())), [rodar]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function encerrar(e: FormEvent<HTMLFormElement>, sessao: SessaoAberta) {
    e.preventDefault();
    const daPropriaPessoa = sessao.operadorId === euId;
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
                  {s.operadorId !== euId && (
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

/** Encerrar as vendas: o turno sai da venda e entra em conferência. Fecha quando todos os caixas forem conferidos. */
function EncerrarVendas({ resumo, aoEncerrar }: { resumo: ResumoDoTurno; aoEncerrar: () => void }) {
  const [observacao, setObservacao] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();
  async function encerrar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (resumo.pedidosAbertos > 0) return setErro(`Há ${resumo.pedidosAbertos} conta(s) aberta(s). Feche ou cancele antes de encerrar as vendas.`);
    if (!confirmando) return setConfirmando(true);
    const ok = await rodar(() => pdv.encerrarVendas(resumo.turno.id, observacao.trim() || undefined));
    if (ok) aoEncerrar();
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={encerrar} aria-labelledby="pdv-encerrar-titulo">
      <h2 id="pdv-encerrar-titulo"><Lock size={16} aria-hidden /> Encerrar as vendas</h2>
      <p className="pdv-muted">Depois de encerrar, ninguém vende neste turno. O turno fecha quando todos os caixas estiverem conferidos.</p>
      <TextField label="Observação (opcional)" value={observacao} maxLength={300} onChange={(e) => setObservacao(e.target.value)} />
      {erro && <Alert tone="error" role="alert">{erro}</Alert>}
      {confirmando && <Alert tone="warning" title={`Encerrar as vendas do ${resumo.turno.numero}º turno?`}>Os terminais saem do turno e os caixas seguem para conferência.</Alert>}
      <div className="pdv-acoes">
        {confirmando && <Button type="button" variant="secondary" onClick={() => setConfirmando(false)}>Voltar</Button>}
        <Button type="submit" disabled={ocupado}>{ocupado ? "Encerrando…" : confirmando ? "Sim, encerrar as vendas" : "Encerrar as vendas"}</Button>
      </div>
    </form>
  );
}
