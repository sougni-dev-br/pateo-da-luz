import { Check, ChevronLeft, ChevronRight, Lock, Maximize2, Minimize2, Plus, RefreshCw, Save, Unlock, UserPlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type DestinoSobra, type TipComputation, type TipComputedParticipant, type TipRosterEmployee,
  closeTipPeriodApi, getTipCommission, getTipRoster, openTipPeriod,
  refreshTipService, removeTipParticipant, setTipGorjetaReal, reopenTipPeriodApi, saveTipParticipants, syncTipParticipants, updateTipPeriod,
} from "../api/client";
import { AjusteServico } from "./gorjeta/AjusteServico";
import { irParaLinhaQuandoPronta } from "./gorjeta/irParaPessoa";
import { classificarSaldo } from "./gorjeta/saldoPequeno";
import { Notice, useNotice } from "../components/Notice";
import { useSession } from "../context/SessionContext";
import { Button, FormField, FormGrid, StatusBadge, Tabs } from "../design-system";
import { hasPermission } from "../lib/permissions";
import "./gorjeta/gorjeta.css";
import { AbaApuracao } from "./gorjeta/AbaApuracao";
import { AbaEquipe } from "./gorjeta/AbaEquipe";
import { AvisoCadastro } from "./gorjeta/AvisoCadastro";
import { AbaFuncoes } from "./gorjeta/AbaFuncoes";
import { AbaContabilidade } from "./gorjeta/AbaContabilidade";
import { AbaVales } from "./gorjeta/AbaVales";
import { useConfirmacao } from "./gorjeta/Confirmacao";
import { AbaPagamento } from "./gorjeta/AbaPagamento";
import { AbaRelatorios } from "./gorjeta/AbaRelatorios";
import { Pendencias } from "./gorjeta/Pendencias";
import { ResumoApuracao } from "./gorjeta/ResumoApuracao";
import { ApelidosContext, nomeComApelido } from "./gorjeta/NomePessoa";
import { avisoDoFechamento } from "./gorjeta/avisoDoFechamento";
import { type LocalRow, MONTHS, inputStyle, money, mutedStyle, panelStyle, toPayload, toRows } from "./gorjeta/gorjetaUtils";

type Aba = "apuracao" | "vales" | "pagamento" | "contabilidade" | "equipe" | "funcoes" | "relatorios";

type Parametros = {
  start: string; end: string; pool: string; deduction: string; pointsTotal: string; diasPadrao: string;
  descontaFalta: boolean; descontaAtestado: boolean; descontaFerias: boolean; descontaOutros: boolean;
  descontaAfastamento: boolean;
  proporcionalEntrada: boolean;
  sobraRescisaoParaSaldo: boolean;
  reservaPontos: string;
  quebraPct: string;
  tetoCobrancaPct: string;
  destinoSobra: DestinoSobra;
};

function parametrosDe(c: TipComputation): Parametros {
  return {
    start: c.periodStart.slice(0, 10), end: c.periodEnd.slice(0, 10),
    pool: String(c.grossPool), deduction: String(c.deductionPercent), pointsTotal: String(c.pointsBudget), diasPadrao: String(c.diasPadrao),
    descontaFalta: c.descontaFalta, descontaAtestado: c.descontaAtestado, descontaFerias: c.descontaFerias, descontaOutros: c.descontaOutros,
    descontaAfastamento: c.descontaAfastamento !== false,
    proporcionalEntrada: c.proporcionalEntrada,
    sobraRescisaoParaSaldo: c.sobraRescisaoParaSaldo === true,
    reservaPontos: String(c.reservaPontos),
    quebraPct: String(c.quebraPercent ?? 0),
    tetoCobrancaPct: String(c.tetoCobrancaPct ?? 30),
    destinoSobra: c.destinoSobra ?? "FUNDO",
  };
}

export function FolhaGorjeta() {
  const { user } = useSession();
  const canEdit = hasPermission(user, "payroll-tips", "edit");
  const canCreate = hasPermission(user, "payroll-tips", "create");
  const canDelete = hasPermission(user, "payroll-tips", "delete");
  const canApprove = hasPermission(user, "payroll-tips", "approve");
  const podeReabrir = hasPermission(user, "payroll-tips", "admin");
  const { notice, setNotice } = useNotice();

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [aba, setAba] = useState<Aba>("apuracao");
  // Atalho "Vales de X": um pedido por clique (n muda a cada um). Vale uma vez só —
  // trocar de aba ou de mês descarta, para o filtro não voltar sozinho depois.
  const [pedidoVales, setPedidoVales] = useState<{ pessoa: string; n: number } | null>(null);
  const pedidosVales = useRef(0);
  function trocarAba(nova: Aba) {
    setPedidoVales(null);
    setAba(nova);
  }
  const { confirmar, caixa: caixaConfirmacao } = useConfirmacao();
  const [comp, setComp] = useState<TipComputation | null>(null);
  const [rows, setRows] = useState<LocalRow[]>([]);
  const [params, setParams] = useState<Parametros | null>(null);
  const [roster, setRoster] = useState<TipRosterEmployee[]>([]);
  const [addEmpId, setAddEmpId] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [ajustandoServico, setAjustandoServico] = useState(false);
  const nomesDosParticipantes = useMemo(
    () => new Map((comp?.participants ?? []).map((p) => [p.employeeId, p.apelido ?? p.employeeName] as const)),
    [comp],
  );
  // Do painel de pendências até a linha da pessoa: a tabela está na aba Apuração.
  function irParaPessoa(employeeId: string) {
    trocarAba("apuracao");
    irParaLinhaQuandoPronta(employeeId, () => setNotice({ tone: "warning", message: "Não achei a linha dessa pessoa na tabela. Limpe os filtros da Apuração e tente de novo." }));
  }
  // Autosave: a edição agenda um salvamento; qualquer outra ação salva antes o que
  // estiver pendente (flush), para não sobrescrever um sync nem bater num período já fechado.
  const rowsRef = useRef<LocalRow[]>([]);
  rowsRef.current = rows;
  const pendente = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emVoo = useRef<Promise<void> | null>(null);

  // Tela cheia: a página cobre a janela (e usa a tela cheia do navegador quando ele deixa).
  const raiz = useRef<HTMLDivElement>(null);
  const [telaCheia, setTelaCheia] = useState(false);

  async function alternarTelaCheia() {
    if (!telaCheia) {
      setTelaCheia(true);
      try { await raiz.current?.requestFullscreen?.(); } catch { /* sem a API, fica o modo janela inteira */ }
      return;
    }
    setTelaCheia(false);
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch { /* já saiu */ }
    }
  }

  useEffect(() => {
    // Esc do navegador sai da tela cheia: a página acompanha.
    const aoMudar = () => { if (!document.fullscreenElement) setTelaCheia(false); };
    const aoTeclar = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.fullscreenElement) setTelaCheia(false); };
    document.addEventListener("fullscreenchange", aoMudar);
    window.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("fullscreenchange", aoMudar);
      window.removeEventListener("keydown", aoTeclar);
    };
  }, []);

  const closed = comp?.status === "CLOSED";
  const readonly = closed || !canEdit;
  const periodoEditavel = useRef<string | null>(null);
  periodoEditavel.current = readonly ? null : comp?.periodId ?? null;
  const erro = (e: unknown) => setNotice({ tone: "error", message: (e as Error).message });

  function aplicar(c: TipComputation) {
    setComp(c);
    setRows(toRows(c));
    setParams(parametrosDe(c));
  }

  // O cálculo mais recente, também quando a edição acabou de ser salva e a tela ainda não redesenhou.
  const compRef = useRef<TipComputation | null>(null);
  compRef.current = comp;
  async function calculoAtual(): Promise<TipComputation> {
    await flush();
    if (!compRef.current) throw new Error("a apuração ainda não carregou");
    return compRef.current;
  }

  function salvarLinhas(): Promise<void> {
    const periodId = periodoEditavel.current;
    if (!periodId) return Promise.resolve();
    setAutoSaving(true);
    const p = saveTipParticipants(periodId, rowsRef.current.map(toPayload))
      .then((c) => { compRef.current = c; setComp(c); })
      .catch(erro)
      .finally(() => { setAutoSaving(false); emVoo.current = null; });
    emVoo.current = p;
    return p;
  }

  // Salva já o que estiver agendado e espera o que estiver a caminho.
  async function flush() {
    if (pendente.current) {
      clearTimeout(pendente.current);
      pendente.current = null;
      await salvarLinhas();
    }
    if (emVoo.current) await emVoo.current;
  }

  async function load() {
    await flush();
    setBusy(true);
    try {
      const [c, emps] = await Promise.all([getTipCommission(year, month), getTipRoster()]);
      aplicar(c);
      setRoster(emps);
    } catch (e) { erro(e); } finally { setBusy(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [year, month]);

  async function changeMonth(delta: number) {
    await flush();
    let m = month + delta;
    let y = year;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    setPedidoVales(null);
    setYear(y);
    setMonth(m);
  }

  async function ensurePeriod(): Promise<string> {
    if (comp?.periodId) return comp.periodId;
    const p = await openTipPeriod(year, month);
    return p.id;
  }

  async function abrirPeriodo() {
    await flush();
    setBusy(true);
    try {
      await ensurePeriod();
      await load();
      setNotice({ tone: "success", message: "Período aberto: serviço puxado do faturamento e equipe carregada do cadastro." });
    } catch (e) { erro(e); } finally { setBusy(false); }
  }

  async function salvarParametros() {
    await flush();
    if (!params || !comp) return;
    setBusy(true);
    try {
      const quebra = Number(params.quebraPct.replace(",", ".")) || 0;
      const retencao = Number(String(params.deduction).replace(",", "."));
      if (quebra < 0 || quebra > 100 || !Number.isFinite(retencao) || retencao < 0 || retencao + quebra > 100) {
        setNotice({ tone: "error", message: "Retenção e quebra precisam ficar entre 0% e 100% somadas." });
        return;
      }
      const id = await ensurePeriod();
      const datasMudaram = params.start !== comp.periodStart.slice(0, 10) || params.end !== comp.periodEnd.slice(0, 10);
      await updateTipPeriod(id, {
        deductionPercent: Number(params.deduction),
        pointsTotal: Math.max(1, Math.round(Number(params.pointsTotal) || 100)),
        diasPadrao: Math.round(Number(params.diasPadrao) || comp.diasPadrao),
        descontaFalta: params.descontaFalta, descontaAtestado: params.descontaAtestado,
        descontaFerias: params.descontaFerias, descontaOutros: params.descontaOutros,
        descontaAfastamento: params.descontaAfastamento,
        proporcionalEntrada: params.proporcionalEntrada,
        sobraRescisaoParaSaldo: params.sobraRescisaoParaSaldo,
        reservaPontos: Math.max(0, Number(params.reservaPontos.replace(",", ".")) || 0),
        quebraPct: Math.min(100, Math.max(0, Number(params.quebraPct.replace(",", ".")) || 0)),
        // Vazio não zera o teto (zero pararia todo desconto sem aviso): fica o que estava.
        tetoCobrancaPct: params.tetoCobrancaPct.trim() === "" ? undefined : Math.min(100, Math.max(0, Number(params.tetoCobrancaPct.replace(",", ".")) || 0)),
        destinoSobra: params.destinoSobra,
        ...(datasMudaram ? { periodStart: params.start, periodEnd: params.end } : {}),
      });
      await load();
      setNotice({ tone: "success", message: "Parâmetros do período salvos." });
    } catch (e) { erro(e); } finally { setBusy(false); }
  }

  // Recálculo automático: cada edição salva e recalcula após 700 ms sem digitar.
  function setRow(employeeId: string, patch: Partial<LocalRow>) {
    const novas = rowsRef.current.map((r) => (r.employeeId === employeeId ? { ...r, ...patch } : r));
    rowsRef.current = novas;
    setRows(novas);
    if (pendente.current) clearTimeout(pendente.current);
    pendente.current = setTimeout(() => { pendente.current = null; void salvarLinhas(); }, 700);
  }

  // Sai da tela com edição pendente: salva.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { void flush(); }, []);

  async function adicionar() {
    await flush();
    if (!addEmpId) return;
    setBusy(true);
    try {
      const id = await ensurePeriod();
      aplicar(await saveTipParticipants(id, [...rowsRef.current.map(toPayload), { employeeId: addEmpId, kind: "PONTOS" }]));
      setAddEmpId("");
    } catch (e) { erro(e); } finally { setBusy(false); }
  }

  async function sincronizar() {
    await flush();
    setBusy(true);
    try {
      const id = await ensurePeriod();
      const { added, elegiveis, atualizados, removidos, desligadosLimpos, computation } = await syncTipParticipants(id);
      aplicar(computation);
      const saiu = removidos ? ` ${removidos} saiu(íram): só recebia(m) salário e deixou(aram) de ter direito.` : "";
      const limpos = desligadosLimpos?.length ? ` Desligados de ciclos fechados saíram do cadastro da gorjeta: ${desligadosLimpos.join(", ")}.` : "";
      setNotice(
        elegiveis === 0
          ? { tone: "warning", message: "Ninguém está marcado como participante. Marque a equipe na aba \"Equipe e funções\"." }
          : { tone: "success", message: `${added} incluído(s) e ${atualizados} atualizado(s) do cadastro.${saiu}${limpos}` },
      );
    } catch (e) { erro(e); } finally { setBusy(false); }
  }

  // Gorjeta real: grava o que está pendente antes, para o cálculo que volta estar em dia.
  async function gravarGorjetaReal(participantId: string, valor: number | null, motivo: string) {
    await flush();
    const c = await setTipGorjetaReal(participantId, valor, motivo);
    aplicar(c);
    setNotice({ tone: "success", message: valor == null ? "Voltou à gorjeta calculada." : "Gorjeta real gravada; a diferença foi para o livre para distribuir." });
  }

  async function remover(p: TipComputedParticipant) {
    if (!p.participantId) return;
    const ok = await confirmar({
      titulo: `Tirar ${p.employeeName} deste período?`,
      texto: "A pessoa sai da apuração deste mês (ocorrências e ajustes dela neste período são perdidos). O cadastro não muda.",
      confirmar: "Tirar do período", perigo: true,
    });
    if (!ok) return;
    setBusy(true);
    try { await removeTipParticipant(p.participantId); await load(); } catch (e) { erro(e); } finally { setBusy(false); }
  }



  async function fechar() {
    await flush();
    if (!comp) return;
    const ok = await confirmar({
      titulo: `Fechar a gorjeta de ${MONTHS[month - 1]}/${year}?`,
      texto: <>
        <p>Os valores ficam gravados no registro de fechamentos ({comp.code}) e não mudam mais sem reabrir, com motivo.</p>
        <p>Distribuído <strong>{money(comp.distribuido)}</strong> · valor do ponto <strong>{money(comp.pointValue)}</strong>{comp.saldo > 0.005 && <> · {classificarSaldo(comp).tipo === "arredondamento" ? "arredondamento" : "saldo"} de <strong>{money(comp.saldo)}</strong> {(comp.saldoAoFundo ?? comp.saldo) > 0.005 ? "vai para o fundo de reserva" : "fica livre no período (não vai ao fundo de reserva)"}</>}.</p>
      </>,
      confirmar: "Fechar período",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const fechado = await closeTipPeriodApi(year, month);
      await load();
      setNotice(avisoDoFechamento(fechado));
    } catch (e) { erro(e); } finally { setBusy(false); }
  }

  const [reabrindo, setReabrindo] = useState(false);
  const [motivoReabrir, setMotivoReabrir] = useState("");
  async function reabrir() {
    await flush();
    setBusy(true);
    try {
      await reopenTipPeriodApi(year, month, motivoReabrir.trim());
      setReabrindo(false);
      setMotivoReabrir("");
      await load();
      setNotice({ tone: "success", message: "Período reaberto. O motivo ficou registrado." });
    } catch (e) { erro(e); } finally { setBusy(false); }
  }

  const disponiveis = roster.filter((e) => !rows.some((r) => r.employeeId === e.id));

  // Apelido de cada pessoa, para as abas que só recebem o nome (extrato, folha, vales).
  const apelidos = new Map((comp?.participants ?? []).filter((p) => p.apelido).map((p) => [p.employeeId, p.apelido as string]));

  return (
    <ApelidosContext.Provider value={apelidos}>
    <div ref={raiz} className={telaCheia ? "gorjeta-tela-cheia" : undefined} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Notice notice={notice} />
      {caixaConfirmacao}

      <div className="cabecalho-periodo">
        <div className="navegador-mes" role="group" aria-label="Competência">
          <button type="button" onClick={() => void changeMonth(-1)} aria-label="Mês anterior" title="Mês anterior"><ChevronLeft size={16} /></button>
          <strong>{MONTHS[month - 1]} / {year}</strong>
          <button type="button" onClick={() => void changeMonth(1)} aria-label="Próximo mês" title="Próximo mês"><ChevronRight size={16} /></button>
        </div>
        <div className="identidade-periodo">
          {comp?.code && <span className="codigo-apuracao" title="Código da apuração">{comp.code}</span>}
          <span className="identidade-periodo-datas">{comp?.label}</span>
          {comp?.periodId && <StatusBadge tone={closed ? "success" : "info"}>{closed ? "Fechada" : "Em apuração"}</StatusBadge>}
        </div>
        <div className="cabecalho-periodo-acoes">
          <span aria-live="polite" className="cabecalho-salvando">{autoSaving ? "salvando…" : ""}</span>
          <button type="button" className="botao-icone" onClick={() => void load()} aria-label="Recarregar" title="Recarregar"><RefreshCw size={15} /></button>
          <Button variant="secondary" onClick={() => void alternarTelaCheia()}
            leadingIcon={telaCheia ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            aria-label={telaCheia ? "Sair da tela cheia" : "Tela cheia"} title={telaCheia ? "Voltar ao tamanho normal (Esc)" : "Ver a tela inteira de uma vez"}>
            <span className="rotulo-tela-cheia">{telaCheia ? "Sair da tela cheia" : "Tela cheia"}</span>
          </Button>
        </div>
      </div>

      <Tabs
        className="abas-gorjeta"
        value={aba}
        onChange={(v) => trocarAba(v as Aba)}
        tabs={[
          { value: "apuracao", label: "Apuração" },
          { value: "vales", label: "Vales" },
          { value: "pagamento", label: "Pagamento e envio" },
          { value: "contabilidade", label: "Contabilidade e folha" },
          { value: "equipe", label: "Equipe" },
          { value: "funcoes", label: "Funções e pontos" },
          { value: "relatorios", label: "Relatórios" },
        ]}
      />

      {aba === "equipe" && (
        <AbaEquipe
          canEdit={canEdit}
          inicioDoCiclo={comp?.periodStart?.slice(0, 10) ?? null}
          onNotice={(tone, message) => setNotice({ tone, message })}
          onChanged={() => { if (comp?.periodId && !closed) void getTipCommission(year, month).then(setComp); }}
        />
      )}

      {aba === "vales" && comp?.periodId && (
        <AbaVales year={year} month={month} canEdit={canEdit} pedidoPessoa={pedidoVales} tetoCobrancaPct={comp.tetoCobrancaPct ?? null} canCreate={canCreate} canDelete={canDelete}
          onNotice={(tone, message) => setNotice({ tone, message })} onChanged={() => void load()} />
      )}
      {aba === "vales" && !comp?.periodId && (
        <div className="estado-vazio">
          <strong>Nenhum período aberto em {MONTHS[month - 1]}/{year}.</strong>
          <span>Os vales são lançados dentro da apuração do mês.</span>
          <Button size="sm" variant="secondary" onClick={() => trocarAba("apuracao")}>Ir para a Apuração</Button>
        </div>
      )}

      {aba === "contabilidade" && (
        <AbaContabilidade year={year} month={month} canEdit={canEdit} onNotice={(tone, message) => setNotice({ tone, message })} />
      )}

      {aba === "funcoes" && (
        <AbaFuncoes
          canEdit={canEdit}
          onNotice={(tone, message) => setNotice({ tone, message })}
          onChanged={() => { if (comp?.periodId && !closed) void getTipCommission(year, month).then(setComp); }}
        />
      )}

      {aba === "relatorios" && (
        <AbaRelatorios comp={comp} canEdit={canEdit} onNotice={(tone, message) => setNotice({ tone, message })}
          onChanged={() => { void getTipCommission(year, month).then(aplicar); }} />
      )}

      {(aba === "apuracao" || aba === "pagamento") && comp && (
        <>
          {comp.periodId != null && (
            <ResumoApuracao comp={comp} compacto={telaCheia || aba === "pagamento"}
              onAjustarServico={readonly ? undefined : () => setAjustandoServico((v) => !v)} />
          )}
          {ajustandoServico && comp.periodId != null && !readonly && (
            <AjusteServico comp={comp}
              onFechar={() => setAjustandoServico(false)}
              onSalvar={async (ajuste, motivo) => {
                await flush();
                await updateTipPeriod(comp.periodId!, { ajusteServico: ajuste, ajusteServicoMotivo: motivo });
                await load();
                setAjustandoServico(false);
                setNotice({ tone: "success", message: "Serviço arrecadado ajustado." });
              }}
              onAtualizarFaturamento={async () => {
                await flush();
                await refreshTipService(comp.periodId!);
                await load();
                setNotice({ tone: "success", message: "Serviço do faturamento atualizado; o ajuste foi mantido." });
              }}
              onErro={erro} />
          )}

          {comp.periodId == null ? (
            <div style={{ ...panelStyle, gap: 8 }}>
              <span>Nenhum período aberto para esta competência.</span>
              <span style={mutedStyle}>
                Abrir puxa o serviço do Faturamento Salão (26 → 25) e traz a equipe marcada em "Equipe e funções", com os pontos da função.
              </span>
              {canEdit && <div><Button onClick={() => void abrirPeriodo()} disabled={busy} leadingIcon={<Plus size={14} />}>Abrir período</Button></div>}
            </div>
          ) : (
            <>
              <Pendencias pendencias={comp.pendencias} avisos={comp.warnings} fechado={closed} compacto={telaCheia || aba === "pagamento"}
                situacao={comp.situacao} nomes={nomesDosParticipantes} onIrPessoa={irParaPessoa}
                onIrRescisoes={() => {
                  trocarAba("apuracao");
                  // Espera a aba desenhar; rola até o bloco e leva o foco para ele.
                  window.setTimeout(() => {
                    const alvo = document.getElementById("rescisoes-do-periodo");
                    alvo?.scrollIntoView({ behavior: "smooth", block: "start" });
                    alvo?.focus({ preventScroll: true });
                  }, 60);
                }} />

              {aba === "apuracao" && params && !telaCheia && (
                <details className="painel-detalhes">
                  <summary>
                    Parâmetros do período <span style={{ ...mutedStyle, fontWeight: 400 }}>
                      — {comp.diasPadrao} dias padrão; descontam: {[comp.descontaFalta && "falta", comp.descontaAtestado && "atestado", comp.descontaFerias && "férias", comp.descontaAfastamento !== false && "afastamento", comp.descontaOutros && "outros"].filter(Boolean).join(", ") || "nada"}{comp.proporcionalEntrada ? "; admitido recebe proporcional" : ""}
                      ; sobra: {({ FUNDO: "fundo de reserva", LIVRE: "livre no período", REDISTRIBUIR: "redistribuída" } as const)[comp.destinoSobra ?? "FUNDO"]}{(comp.quebraPercent ?? 0) > 0 ? `; quebra ${comp.quebraPercent}%` : ""}; parte de quem saiu: {comp.sobraRescisaoParaSaldo ? "vai para o livre" : "fica com quem continua"}
                    </span>
                  </summary>
                  <div className="painel-detalhes-corpo">
                  <FormGrid cols={4}>
                    <FormField label="Início"><input style={inputStyle} type="date" value={params.start} disabled={readonly} onChange={(e) => setParams({ ...params, start: e.target.value })} /></FormField>
                    <FormField label="Fim"><input style={inputStyle} type="date" value={params.end} disabled={readonly} onChange={(e) => setParams({ ...params, end: e.target.value })} /></FormField>
                    <FormField label="Retenção (%)"><input style={inputStyle} type="number" step="0.01" value={params.deduction} disabled={readonly} onChange={(e) => setParams({ ...params, deduction: e.target.value })} /></FormField>
                    <FormField label="Pontos de referência"><input style={inputStyle} type="number" step="1" min="1" value={params.pointsTotal} disabled={readonly} onChange={(e) => setParams({ ...params, pointsTotal: e.target.value })} /></FormField>
                    <FormField label="Quebra (%)"><input style={inputStyle} type="number" step="0.01" min="0" max="100" value={params.quebraPct} disabled={readonly} title="Retenção da casa para quebra de pratos, utensílios etc.: sai do serviço além da retenção e não vira ponto" onChange={(e) => setParams({ ...params, quebraPct: e.target.value })} /></FormField>
                    <FormField label="Teto da cobrança errada (%)"><input style={inputStyle} type="number" step="1" min="0" max="100" value={params.tetoCobrancaPct} disabled={readonly} title="Quanto da gorjeta de cada pessoa a cobrança errada pode descontar por período; o resto passa ao próximo" onChange={(e) => setParams({ ...params, tetoCobrancaPct: e.target.value })} /></FormField>
                    <FormField label="Dias padrão de trabalho"><input style={inputStyle} type="number" step="1" min="1" max="31" value={params.diasPadrao} disabled={readonly} onChange={(e) => setParams({ ...params, diasPadrao: e.target.value })} /></FormField>
                    <FormField label="Pontos da reserva da casa"><input style={inputStyle} type="number" step="0.5" min="0" value={params.reservaPontos} disabled={readonly} title="Vão para o fundo de reserva: pontos × valor do ponto" onChange={(e) => setParams({ ...params, reservaPontos: e.target.value })} /></FormField>
                  </FormGrid>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 14 }}>
                    <span style={mutedStyle}>Reduzem o rateio:</span>
                    {([["descontaFalta", "Falta injustificada"], ["descontaAtestado", "Atestado"], ["descontaFerias", "Férias"], ["descontaAfastamento", "Afastamento não remunerado"], ["descontaOutros", "Outros dias"], ["proporcionalEntrada", "Admitido no período: proporcional aos dias"]] as const).map(([k, label]) => (
                      <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <input type="checkbox" checked={params[k]} disabled={readonly} onChange={(e) => setParams({ ...params, [k]: e.target.checked })} />{label}
                      </label>
                    ))}
                  </div>
                  {/* Quem saiu recebe o mesmo nos dois modos; muda só o ponto de quem fica e o livre. */}
                  <fieldset style={{ border: "none", margin: 0, padding: 0, display: "flex", gap: 16, flexWrap: "wrap", fontSize: 14 }}>
                    <legend style={{ ...mutedStyle, padding: 0, marginBottom: 6 }}>Parte de quem saiu no período (o que deixou de ganhar depois da saída):</legend>
                    {([[false, "Fica com quem continua (sobe o ponto do mês)"], [true, "Vai para o livre para distribuir"]] as const).map(([valor, label]) => (
                      <label key={String(valor)} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <input type="radio" name="sobraRescisaoParaSaldo" checked={params.sobraRescisaoParaSaldo === valor} disabled={readonly}
                          onChange={() => setParams({ ...params, sobraRescisaoParaSaldo: valor })} />{label}
                      </label>
                    ))}
                  </fieldset>
                  <fieldset style={{ border: "none", margin: 0, padding: 0, display: "flex", gap: 16, flexWrap: "wrap", fontSize: 14 }}>
                    <legend style={{ ...mutedStyle, padding: 0, marginBottom: 6 }}>Pontos não distribuídos (o que sobra do líquido):</legend>
                    {([["FUNDO", "Vão para o fundo de reserva"], ["LIVRE", "Ficam livres no período (não vão ao fundo)"], ["REDISTRIBUIR", "Redistribuir entre quem participa (sobe o ponto)"]] as const).map(([valor, label]) => (
                      <label key={valor} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <input type="radio" name="destinoSobra" checked={params.destinoSobra === valor} disabled={readonly}
                          onChange={() => setParams({ ...params, destinoSobra: valor })} />{label}
                      </label>
                    ))}
                  </fieldset>
                  <span style={mutedStyle}>Estas são as regras do período; em cada pessoa, o botão de regras (engrenagem) permite decidir diferente. Folga normal não desconta: já está embutida nos dias padrão. Mudar as datas repuxa o serviço do faturamento (o ajuste é mantido). O ajuste do serviço fica em "Serviço arrecadado → ajustar", no resumo.</span>
                  {!readonly && <div><Button onClick={() => void salvarParametros()} disabled={busy} leadingIcon={<Save size={14} />}>Salvar parâmetros</Button></div>}
                  </div>
                </details>
              )}

              {aba === "apuracao" && !readonly && !telaCheia && comp.periodId != null && (
                <AvisoCadastro periodId={comp.periodId} versao={comp} ocupado={busy} podeAtualizar={canEdit} onAtualizar={() => void sincronizar()} onNotice={(tone, message) => setNotice({ tone, message })} />
              )}

              {aba === "apuracao" && !readonly && !telaCheia && (
                <div className="barra-lista">
                  <Button variant="secondary" size="sm" onClick={() => void sincronizar()} disabled={busy} leadingIcon={<UserPlus size={14} />}
                    title="Inclui quem foi marcado na equipe e atualiza os pontos-base">
                    Atualizar do cadastro
                  </Button>
                  <span className="grupo-incluir">
                    <select value={addEmpId} onChange={(e) => setAddEmpId(e.target.value)} aria-label="Incluir pessoa avulsa">
                      <option value="">Incluir pessoa avulsa…</option>
                      {disponiveis.map((e) => <option key={e.id} value={e.id}>{nomeComApelido(`${e.firstName} ${e.lastName}`, e.displayName)}{e.isActive ? "" : " (desligado)"}</option>)}
                    </select>
                    <Button variant="secondary" size="sm" onClick={() => void adicionar()} disabled={!addEmpId || busy} leadingIcon={<Plus size={14} />}>Incluir</Button>
                  </span>
                </div>
              )}

              {aba === "apuracao" && (
                <AbaApuracao comp={comp} rows={rows} readonly={readonly} onRow={setRow}
                  onRemove={(p) => void remover(p)} onGorjetaReal={gravarGorjetaReal} conferencia={{ obterCalculo: calculoAtual, onErro: (m) => setNotice({ tone: "error", message: m }) }} onVerVales={(id) => { pedidosVales.current += 1; setPedidoVales(id ? { pessoa: id, n: pedidosVales.current } : null); setAba("vales"); }}
                  recibo={{
                    antesDeGravar: flush,
                    onAplicado: (c) => { aplicar(c); setNotice({ tone: "success", message: "Termo de rescisão lido: a gorjeta paga ficou registrada e saiu da lista a pagar." }); },
                    onErro: (m) => setNotice({ tone: "error", message: m }),
                  }} />
              )}
              {aba === "pagamento" && (
                <AbaPagamento comp={comp} rows={rows} readonly={readonly} onRow={setRow} onError={(m) => setNotice({ tone: "error", message: m })} />
              )}

              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {closed ? (
                  <>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--muted)" }}>
                      <Lock size={14} /> Fechado{comp.fechamento ? ` — registro ${comp.fechamento.code}, por ${comp.fechamento.closedByName} em ${new Date(comp.fechamento.closedAt).toLocaleString("pt-BR")}` : ""}.
                    </span>
                    {podeReabrir && !reabrindo && <Button variant="secondary" onClick={() => setReabrindo(true)} disabled={busy} leadingIcon={<Unlock size={14} />}>Reabrir período</Button>}
                    {reabrindo && (
                      <div className="barra-lista" style={{ flex: "1 1 100%" }}>
                        <input autoFocus value={motivoReabrir} onChange={(e) => setMotivoReabrir(e.target.value)}
                          placeholder="Motivo da reabertura (fica gravado no registro)" aria-label="Motivo da reabertura"
                          style={{ ...inputStyle, flex: "1 1 320px", width: "auto" }} />
                        <Button onClick={() => void reabrir()} disabled={busy || motivoReabrir.trim().length < 10} leadingIcon={<Unlock size={14} />}>Confirmar reabertura</Button>
                        {motivoReabrir.trim().length < 10 && <span className="dica-minimo">faltam {10 - motivoReabrir.trim().length} letra(s) no motivo</span>}
                        <button type="button" className="barra-lista-link" onClick={() => { setReabrindo(false); setMotivoReabrir(""); }}>cancelar</button>
                        <span style={{ ...mutedStyle, flexBasis: "100%" }}>O fechamento atual continua guardado; fechar de novo cria a versão seguinte.</span>
                      </div>
                    )}
                  </>
                ) : (
                  <Button onClick={() => void fechar()} disabled={!canApprove || busy || autoSaving || !comp.check.ok} leadingIcon={<Check size={14} />}
                    title={comp.check.ok ? undefined : "Resolva as pendências em vermelho antes de fechar."}>
                    Fechar período
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
    </ApelidosContext.Provider>
  );
}
