import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Wand2,
  X,
} from "lucide-react";
import { DRECategoryOptions, DRE_GROUPS } from "../components/DRECategoryOptions";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  assignDRECategory,
  bulkAssignDRECategory,
  downloadDrePdf,
  getDRECategories,
  getDREDrill,
  getDRELineDrill,
  getDREPending,
  getDRESummary,
  saveDRECategory as saveDRECategoryApi,
  seedDRECategories,
  type DRERecorte, type DRECategory,
  type DRELinhaDetalhe,
  type DREExpenseGroup,
  type DREPendingRow,
  type DRESummary,
} from "../api/client";
import { Notice, useNotice } from "../components/Notice";
import { useSession } from "../context/SessionContext";
import { hasPermission } from "../lib/permissions";
import { Alert, Button, IconButton, Money, Select, Tabs, useFormatCurrency } from "../design-system";
import { formatDate } from "../utils/format";
import { dataLocalIso } from "../lib/datas";
import { DREEvolucao } from "./dre/DREEvolucao";
import { DREFiltro } from "./dre/DREFiltro";
import {
  consultaDoPeriodo, rotuloDoPeriodo, rotulosDeComparacao, variacaoPercentual, type PeriodoDre,
} from "./dre/periodo";

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

type DrillRow = {
  installmentId: string;
  purchaseId: string | null;
  purchaseDate: string;
  supplierName: string;
  invoiceNumber: string | null;
  purchaseNumber: string | null;
  expenseType: string;
  installment: number | null;
  dueDate: string | null;
  paidDate: string | null;
  amount: number;
  paidAmount: number | null;
  effectiveAmount: number;
  status: string;
  dreCategoryId: string | null;
  dreCategoryName: string;
  // "EXTRA" = diária de extra; "FOLHA" = item da folha (não são parcela de compra: sem troca de categoria).
  origem?: "EXTRA" | "FOLHA" | "GUIA" | "ITEM";
  produto?: string;
  tipoGuia?: string;
  tipoFolha?: string;
  periodoFolha?: string;
  // Gorjeta repassada que está dentro do valor lançado e já saiu de Pessoal (ver dre-gorjeta.ts).
  gorjetaAbatida?: number;
};

const TIPO_FOLHA_LABEL: Record<string, string> = {
  SALARIO: "Salário", RESCISAO: "Rescisão", ADIANTAMENTO: "Adiantamento",
  VALE_TRANSPORTE: "Vale-transporte", FERIAS: "Férias", DECIMO_TERCEIRO: "13º salário",
};

type Mode = "dre" | "categories" | "classify";

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────


function pct(v: number | null | undefined, decimals = 1) {
  if (v == null || !isFinite(v)) return "—";
  // Formato pt-BR (virgula decimal) — .toFixed() produz ponto e sai errado
  // em telas em portugues. Consistente com o componente <Percent /> do DS.
  const formatted = v.toLocaleString("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return `${formatted}%`;
}

function safePct(numerator: number, base: number): number | null {
  if (!base || !isFinite(base)) return null;
  return (numerator / base) * 100;
}

function colorClass(v: number) {
  return v > 0 ? "text-success" : v < 0 ? "text-danger" : "";
}

function statusLabel(s: string) {
  const map: Record<string, string> = {
    OPEN: "Aberto", PAID: "Pago", PAID_LATE: "Pago c/ atraso",
    OVERDUE: "Vencido", CANCELLED: "Cancelado", COMPRA: "Compra",
  };
  return map[s] ?? s;
}

function toDateInput(d: Date): string {
  return dataLocalIso(d);
}

// DRE_GROUPS e DRECategoryOptions vêm de ../components/DRECategoryOptions

// ─────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────

export function DRE() {
  const fmt = useFormatCurrency();
  const { user } = useSession();
  const canEdit = hasPermission(user, "dre", "edit");
  // Semear categorias gerenciais reescreve a estrutura do DRE: exige a acao "Administrar".
  const isAdmin = hasPermission(user, "dre", "admin");
  const [mode, setMode] = useState<Mode>("dre");
  const now = new Date();

  // Período escolhido (mês, trimestre, semestre, ano ou intervalo livre)
  const [periodo, setPeriodo] = useState<PeriodoDre>(() => ({
    mode: "month",
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    quarter: Math.floor(now.getMonth() / 3) + 1,
    semester: now.getMonth() < 6 ? 1 : 2,
    from: toDateInput(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: toDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  }));
  const [comparatives, setComparatives] = useState(true);
  // Navegar rápido pelas setas dispara várias cargas: só a última vale.
  const cargaRef = useRef(0);
  // O mesmo para os detalhamentos: resposta de um período anterior não pode cair sob o total novo.
  const detalheRef = useRef(0);

  const [data, setData] = useState<{
    current: DRESummary;
    prevMonth: DRESummary | null;
    prevYear: DRESummary | null;
    recorte?: DRERecorte | null;
    periodo: PeriodoDre;
  } | null>(null);
  const [categories, setCategories] = useState<DRECategory[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [gruposAbertos, setGruposAbertos] = useState<Set<string>>(() => new Set());
  const [expandedExpense, setExpandedExpense] = useState<string | null>(null);
  const [drillRows, setDrillRows] = useState<DrillRow[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);
  const [linhaAberta, setLinhaAberta] = useState<string | null>(null);
  const [linhaDetalhe, setLinhaDetalhe] = useState<DRELinhaDetalhe | null>(null);
  const [linhaLoading, setLinhaLoading] = useState(false);
  const { notice, setNotice } = useNotice();

  // AbortError = timeout interno do fetchWithTimeout ou cancelamento do browser.
  // Não exibir como erro vermelho — é uma falha silenciosa de rede/latência.
  function isAbortError(e: unknown): boolean {
    return e instanceof Error && (e.name === "AbortError" || e.message.toLowerCase().includes("aborted"));
  }

  // Carrega apenas as categorias (usado pelo seed e pelo CRUD de categorias).
  // Independente do DRE summary — nunca falha silenciosamente a tabela.
  async function loadCategories() {
    try {
      const cats = await getDRECategories(true);
      setCategories(cats);
    } catch (e) {
      if (!isAbortError(e)) {
        setNotice({ tone: "error", message: "Erro ao carregar categorias DRE." });
      }
    }
  }

  // Carrega DRE summary + categorias usando allSettled:
  // se o summary falhar (lento, timeout, sem dados), as categorias ainda carregam.
  async function load() {
    const carga = ++cargaRef.current;
    setLoading(true);
    setLoadError(false);
    detalheRef.current++;
    setExpandedExpense(null);
    setLinhaAberta(null);
    try {
      const params = { ...consultaDoPeriodo(periodo), comparatives };

      const [summaryResult, catsResult] = await Promise.allSettled([
        getDRESummary(params),
        getDRECategories(true),
      ]);

      if (carga !== cargaRef.current) return;

      if (catsResult.status === "fulfilled") {
        setCategories(catsResult.value);
      } else if (!isAbortError(catsResult.reason)) {
        setNotice({ tone: "error", message: "Erro ao carregar categorias DRE." });
      }

      if (summaryResult.status === "fulfilled") {
        setData({ ...summaryResult.value, periodo });
      } else if (!isAbortError(summaryResult.reason)) {
        const msg =
          summaryResult.reason instanceof Error
            ? summaryResult.reason.message
            : "Erro ao carregar resumo do DRE.";
        setNotice({ tone: "error", message: msg });
        setData(null);
        setLoadError(true);
      }
    } finally {
      if (carga === cargaRef.current) setLoading(false);
    }
  }

  // No período livre as datas só valem ao clicar em "Aplicar".
  useEffect(() => { load(); }, [periodo.mode, periodo.year, periodo.month, periodo.quarter, periodo.semester, comparatives]);

  async function toggleDrill(dreCategoryId: string | null) {
    const key = dreCategoryId ?? "__uncategorized__";
    if (expandedExpense === key) { setExpandedExpense(null); return; }
    setExpandedExpense(key);
    setDrillLoading(true);
    const pedido = ++detalheRef.current;
    try {
      const rows = await getDREDrill({ ...consultaDoPeriodo(periodo), dreCategoryId: dreCategoryId ?? undefined });
      if (pedido === detalheRef.current) setDrillRows(rows);
    } catch {
      setNotice({ tone: "error", message: "Erro ao carregar detalhes." });
    } finally {
      setDrillLoading(false);
    }
  }

  // Abre/fecha o detalhe de uma linha de receita ou CMV (a chave inclui o canal, para cada canal abrir o seu).
  async function toggleLinha(linha: string, canal?: string) {
    const chave = `${linha}:${canal ?? ""}`;
    if (linhaAberta === chave) { setLinhaAberta(null); return; }
    setLinhaAberta(chave);
    setLinhaDetalhe(null);
    setLinhaLoading(true);
    const pedido = ++detalheRef.current;
    try {
      const detalhe = await getDRELineDrill({ linha, canal, ...consultaDoPeriodo(periodo) });
      if (pedido === detalheRef.current) setLinhaDetalhe(detalhe);
    } catch {
      setNotice({ tone: "error", message: "Erro ao carregar detalhes." });
      setLinhaAberta(null);
    } finally {
      setLinhaLoading(false);
    }
  }

  // Props do DRERow para a linha ficar clicável.
  const detalheDe = (linha: string, canal?: string) => ({
    aberto: linhaAberta === `${linha}:${canal ?? ""}`,
    onToggle: () => toggleLinha(linha, canal),
    loading: linhaLoading,
    dados: linhaDetalhe,
  });

  async function handleExportPdf() {
    if (!data || loading) return;
    setPdfLoading(true);
    try {
      await downloadDrePdf(consultaDoPeriodo(periodo));
      setNotice({ tone: "success", message: "PDF gerado com sucesso." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Erro ao gerar PDF.";
      setNotice({ tone: "error", message: `Erro ao gerar PDF: ${msg}` });
    } finally {
      setPdfLoading(false);
    }
  }

  async function handleSeed() {
    try {
      const r = await seedDRECategories();
      setNotice({ tone: "success", message: `Seed concluído: ${r.created} criadas, ${r.skipped} já existiam.` });
      await loadCategories();
    } catch (e) {
      setNotice({ tone: "error", message: e instanceof Error ? e.message : "Erro ao criar categorias." });
    }
  }

  const cur = data?.current;
  const pm  = data?.prevMonth;
  const py  = data?.prevYear;

  const periodLabel = rotuloDoPeriodo(periodo);
  const rotulos = rotulosDeComparacao(periodo);
  // Cartões comparam com o período anterior; no ano (sem ele) comparam com o ano anterior.
  const base = pm ?? py;
  const rotuloBase = pm ? rotulos.anterior : rotulos.anoAnterior;
  // Período em andamento: só a receita tem comparação honesta (mesmos dias). O resto não leva percentual.
  const recorte = data?.recorte ?? null;
  const delta = (atual: number, anterior: number | undefined, bomSeSobe: boolean) =>
    !recorte && base && rotuloBase ? { valor: variacaoPercentual(atual, anterior), bomSeSobe, rotulo: rotuloBase } : undefined;
  const semPercentual = recorte ? "Período em andamento: sem %" : undefined;
  const trechoBase = recorte?.anterior ?? recorte?.anoAnterior;
  const deltaReceita = !recorte
    ? delta(cur?.revenue.grossAmount ?? 0, base?.revenue.grossAmount, true)
    : recorte.atual && trechoBase
      ? { valor: variacaoPercentual(recorte.atual.grossAmount, trechoBase.receita.grossAmount), bomSeSobe: true, rotulo: trechoBase.rotulo }
      : undefined;
  // Receita que preenche as colunas de comparação: o mesmo trecho, ou o período inteiro se já acabou.
  const recPm = recorte ? recorte.anterior?.receita : pm?.revenue;
  const recPy = recorte ? recorte.anoAnterior?.receita : py?.revenue;
  const rotuloReceitaPm = recorte?.anterior?.rotulo;
  const rotuloReceitaPy = recorte?.anoAnterior?.rotulo;
  const todosAbertos = !!cur?.expenseGroups?.length && cur.expenseGroups.every((g) => gruposAbertos.has(g.key));
  const alternarGrupo = (key: string) => {
    setGruposAbertos((atual) => {
      const novo = new Set(atual);
      if (!novo.delete(key)) novo.add(key);
      return novo;
    });
    setExpandedExpense(null);
  };

  return (
    <div className="stack dre-page">
      <Notice notice={notice} />

      <Tabs
        value={mode}
        onChange={(v) => setMode(v as typeof mode)}
        tabs={[
          { value: "dre", label: "DRE Gerencial" },
          { value: "categories", label: "Categorias DRE" },
          { value: "classify", label: <><Tag size={13} style={{ verticalAlign: "middle", marginRight: 4 }} />Classificar Despesas</> }
        ]}
      />

      {mode === "categories" && (
        <CategoriesPanel
          categories={categories}
          canEdit={canEdit}
          isAdmin={isAdmin}
          onSaved={loadCategories}
          onSeed={handleSeed}
          notify={(t, m) => setNotice({ tone: t, message: m })}
        />
      )}

      {mode === "classify" && (
        <ClassifyPanel
          periodo={periodo}
          categories={categories}
          canEdit={canEdit}
          notify={(t, m) => setNotice({ tone: t, message: m })}
          onClassified={() => { load(); }}
        />
      )}

      {mode === "dre" && (
        <>
          <DREFiltro
            periodo={periodo}
            onChange={setPeriodo}
            comparatives={comparatives}
            onComparatives={setComparatives}
            onReload={load}
            onExport={handleExportPdf}
            exportDisabled={loading || !data || pdfLoading}
            exportLabel={pdfLoading ? "Gerando PDF..." : "Exportar PDF"}
          />

          {loading ? (
            <div className="dre-skeleton" role="status" aria-label="Carregando DRE">
              {Array.from({ length: 6 }, (_, i) => <span key={i} className="dre-skeleton__card" />)}
              <span className="dre-skeleton__table" />
              <p className="text-muted">Calculando o DRE...{periodo.mode === "year" ? " O ano inteiro leva um pouco mais." : ""}</p>
            </div>
          ) : loadError && !cur ? (
            <div style={{ padding: "32px 0", textAlign: "center" }}>
              <p className="text-muted" style={{ marginBottom: 12 }}>
                Não foi possível carregar o DRE para este período.
              </p>
              <button type="button" className="btn-secondary" onClick={load}>
                <RefreshCw size={14} /> Tentar novamente
              </button>
            </div>
          ) : !cur ? (
            <p className="text-muted" style={{ padding: "24px 0", textAlign: "center" }}>
              Nenhum dado encontrado para este período.
            </p>
          ) : cur ? (
            <>
              {/* ── Aviso receita zero ── */}
              {cur.revenue.grossAmount === 0 && (
                <Alert tone="info" icon={<AlertTriangle size={15} />}>
                  Não há faturamento lançado neste período. Percentuais e margem não podem ser calculados.
                </Alert>
              )}

              {/* ── Cards ── */}
              <div className="dre-cards">
                <DRECard
                  label="Receita Bruta"
                  value={cur.revenue.grossAmount}
                  sub={`Líquida: ${fmt(cur.revenue.netAmount)}`}
                  delta={deltaReceita}
                />
                <DRECard
                  label="CMV"
                  value={cur.cmv.cmvReal}
                  sub={cur.cmv.cmvPercent != null ? `${pct(cur.cmv.cmvPercent)} da receita` : "sem inventário"}
                  warn={!cur.cmv.hasInventoryData}
                  delta={delta(cur.cmv.cmvReal, base?.cmv.cmvReal, false)}
                  nota={semPercentual}
                />
                <DRECard
                  label="Lucro Bruto"
                  value={cur.lucroBruto}
                  sub={pct(cur.margemBruta) + " de margem"}
                  signed
                  delta={delta(cur.lucroBruto, base?.lucroBruto, true)}
                  nota={semPercentual}
                />
                <DRECard
                  label="Total Despesas"
                  value={cur.totalExpenses}
                  sub={pct(safePct(cur.totalExpenses, cur.revenue.grossAmount)) + " da receita"}
                  delta={delta(cur.totalExpenses, base?.totalExpenses, false)}
                  nota={semPercentual}
                />
                <DRECard
                  label="Lucro Operacional"
                  value={cur.ebitda}
                  sub={pct(cur.ebitdaPercent) + " da receita"}
                  signed
                  highlight
                  delta={delta(cur.ebitda, base?.ebitda, true)}
                  nota={semPercentual}
                />
                <DRECard
                  label="Margem Final"
                  value={null}
                  sub={pct(cur.ebitdaPercent)}
                  signed={cur.ebitda >= 0}
                  highlight
                  pctOnly
                />
              </div>

              {data?.periodo === periodo && periodo.mode !== "month" && periodo.mode !== "range" && (
                <DREEvolucao consulta={consultaDoPeriodo(periodo) as { year: number; period: string }} />
              )}

              <details className="dre-vision-block">
                <summary className="dre-vision-block__header">
                  <span className="dre-vision-block__eyebrow">Comparativo CMV</span>
                  <strong className="dre-vision-block__title">Visão atual x visão gerencial</strong>
                  <span className="dre-vision-block__resumo">
                    CMV gerencial {pct(cur.cmv.views.managerial.cmvPercent)} · atual {pct(cur.cmv.views.accounting.cmvPercent)}
                  </span>
                </summary>
                <div className="dre-cards dre-cards-secondary">
                  <DRECard
                    label={cur.cmv.views.accounting.label}
                    value={cur.cmv.views.accounting.cmvReal}
                    sub={cur.cmv.views.accounting.cmvPercent != null ? `${pct(cur.cmv.views.accounting.cmvPercent)} da receita` : "sem inventario"}
                    warn={!cur.cmv.hasInventoryData}
                  />
                  <DRECard
                    label={cur.cmv.views.managerial.label}
                    value={cur.cmv.views.managerial.cmvReal}
                    sub={cur.cmv.views.managerial.cmvPercent != null ? `${pct(cur.cmv.views.managerial.cmvPercent)} da receita` : "sem inventario"}
                    warn={!cur.cmv.hasInventoryData}
                  />
                  <DRECard
                    label="Lucro Bruto Gerencial"
                    value={cur.cmv.views.managerial.lucroBruto}
                    sub={pct(cur.cmv.views.managerial.margemBruta) + " de margem"}
                    signed
                  />
                  <DRECard
                    label="Lucro Oper. Gerencial"
                    value={cur.cmv.views.managerial.ebitda}
                    sub={pct(cur.cmv.views.managerial.ebitdaPercent) + " da receita"}
                    signed
                    highlight
                  />
                </div>
              </details>

              {/* ── CMV warning ── */}
              {cur.cmv.warning && (
                <Alert tone="warning" icon={<AlertTriangle size={15} />}>{cur.cmv.warning}</Alert>
              )}

              {recorte && (
                <p className="dre-recorte-aviso">
                  <strong>Período em andamento.</strong>{" "}
                  {recorte.ate
                    ? <>Nas linhas de receita, os comparativos usam os mesmos dias ({[rotuloReceitaPm, rotuloReceitaPy].filter(Boolean).join(" e ")}). </>
                    : <>Ainda não há receita lançada para comparar. </>}
                  CMV, estoque, lucro e despesas são lançamentos do período: os comparativos aparecem inteiros e sem percentual.
                </p>
              )}

              {/* ── DRE table ── */}
              <div className="dre-table-wrap">
                <table className={`dre-table${recorte ? " dre-table--andamento" : ""}`}>
                  <thead>
                    <tr>
                      <th style={{ width: "46%" }}>Linha DRE</th>
                      <th className="text-right">{periodLabel}</th>
                      <th className="text-right dre-pct-col">%</th>
                      {pm && <th className="text-right text-muted">{rotulos.anterior}{rotuloReceitaPm && <span className="dre-th-sub">receita {rotuloReceitaPm}</span>}</th>}
                      {py && <th className="text-right text-muted">{rotulos.anoAnterior}{rotuloReceitaPy && <span className="dre-th-sub">receita {rotuloReceitaPy}</span>}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {/* ── RECEITAS ── */}
                    <DREGroup label="RECEITAS" />

                    {Object.entries(cur.revenue.byChannel)
                      .sort((a, b) => b[1] - a[1])
                      .map(([ch, val]) => (
                        <DRERow
                          key={ch}
                          label={`  Receita bruta — ${ch}`}
                          cur={val}
                          base={cur.revenue.grossAmount}
                          pm={recPm?.byChannel[ch]}
                          py={recPy?.byChannel[ch]}
                          prevMonthLabel={rotuloReceitaPm}
                          prevYearLabel={rotuloReceitaPy}
                          recortada
                          hasPm={!!pm} hasPy={!!py}
                          detalhe={detalheDe("receita-canal", ch)}
                        />
                      ))}

                    {/* Duas linhas, nao uma: a taxa de servico e a comissao saem do
                        bruto por motivos diferentes e antes nenhuma das duas aparecia. */}
                    <DRERow
                      label="(−) Taxa de serviço (repassada à equipe)"
                      cur={-cur.revenue.serviceAmount}
                      base={cur.revenue.grossAmount}
                      pm={recPm ? -recPm.serviceAmount : undefined}
                      py={recPy ? -recPy.serviceAmount : undefined}
                      prevMonthLabel={rotuloReceitaPm}
                      prevYearLabel={rotuloReceitaPy}
                      recortada
                      hasPm={!!pm} hasPy={!!py}
                      detalhe={detalheDe("servico")}
                      negative
                    />

                    <DRERow
                      label="(−) Comissão das plataformas de delivery"
                      cur={-cur.revenue.platformCommission}
                      base={cur.revenue.grossAmount}
                      pm={recPm ? -recPm.platformCommission : undefined}
                      py={recPy ? -recPy.platformCommission : undefined}
                      prevMonthLabel={rotuloReceitaPm}
                      prevYearLabel={rotuloReceitaPy}
                      recortada
                      hasPm={!!pm} hasPy={!!py}
                      detalhe={detalheDe("comissao")}
                      negative
                    />

                    <DRETotal
                      label="(=) RECEITA LÍQUIDA"
                      cur={cur.revenue.netAmount}
                      base={cur.revenue.grossAmount}
                      pm={recPm?.netAmount}
                      py={recPy?.netAmount}
                      prevMonthLabel={rotuloReceitaPm}
                      prevYearLabel={rotuloReceitaPy}
                      recortada
                      hasPm={!!pm} hasPy={!!py}
                    />

                    {/* ── CMV ── */}
                    <DREGroup label={cur.cmv.hasInventoryData ? "CMV REAL (Estoque Inicial + Compras − Estoque Final)" : "CMV POR COMPRAS (sem inventário)"} />

                    <DRERow label="  Estoque inicial"
                      cur={cur.cmv.estoqueInicial} base={cur.revenue.grossAmount}
                      pm={pm?.cmv.estoqueInicial} py={py?.cmv.estoqueInicial}
                      hasPm={!!pm} hasPy={!!py} detalhe={detalheDe("estoque-inicial")} />
                    <DRERow label="(+) Compras no período"
                      cur={cur.cmv.compras} base={cur.revenue.grossAmount}
                      pm={pm?.cmv.compras} py={py?.cmv.compras}
                      hasPm={!!pm} hasPy={!!py} detalhe={detalheDe("cmv-compras")} />
                    <DRERow label="(−) Estoque final"
                      cur={-cur.cmv.estoqueFinal} base={cur.revenue.grossAmount}
                      pm={pm ? -pm.cmv.estoqueFinal : undefined}
                      py={py ? -py.cmv.estoqueFinal : undefined}
                      hasPm={!!pm} hasPy={!!py} detalhe={detalheDe("estoque-final")} negative />

                    <DRETotal
                      label={cur.cmv.hasInventoryData ? "(=) CMV REAL" : "(=) CMV (ESTIMADO — sem inventário)"}
                      cur={cur.cmv.cmvReal}
                      base={cur.revenue.grossAmount}
                      pm={pm?.cmv.cmvReal} py={py?.cmv.cmvReal}
                      hasPm={!!pm} hasPy={!!py}
                      warning
                    />

                    {/* ── LUCRO BRUTO ── */}
                    <DRETotal
                      label="(=) LUCRO BRUTO"
                      cur={cur.lucroBruto}
                      base={cur.revenue.grossAmount}
                      pm={pm?.lucroBruto} py={py?.lucroBruto}
                      hasPm={!!pm} hasPy={!!py}
                      highlight
                    />

                    {/* ── DESPESAS POR GRUPO ── */}
                    <tr className="dre-group-row">
                      <td colSpan={5}>
                        <span>DESPESAS OPERACIONAIS</span>
                        {(cur.expenseGroups ?? []).length > 0 && (
                          <button
                            type="button"
                            className="dre-expand-all"
                            onClick={() => { setGruposAbertos(todosAbertos ? new Set() : new Set(cur.expenseGroups!.map((g) => g.key))); setExpandedExpense(null); }}
                          >
                            {todosAbertos ? "Recolher grupos" : "Abrir todos os grupos"}
                          </button>
                        )}
                      </td>
                    </tr>

                    {(cur.expenseGroups ?? []).length === 0 && (
                      <tr className="dre-row">
                        <td colSpan={5} className="text-muted dre-empty-row" style={{ fontStyle: "italic", paddingLeft: 24 }}>
                          Nenhuma despesa categorizada no período.
                        </td>
                      </tr>
                    )}

                    {(cur.expenseGroups ?? []).map((grp) => {
                      const isGroupOpen = gruposAbertos.has(grp.key);
                      const pmGrp = pm?.expenseGroups?.find((g) => g.key === grp.key);
                      const pyGrp = py?.expenseGroups?.find((g) => g.key === grp.key);
                      const grpPct = safePct(grp.total, cur.revenue.grossAmount);

                      return (
                        <Fragment key={grp.key}>
                          {/* Group header row */}
                          <tr
                            className={`dre-expense-group ${isGroupOpen ? "dre-expanded" : ""}`}
                            onClick={() => alternarGrupo(grp.key)}
                            style={{ cursor: "pointer" }}
                          >
                            <td data-cell-label="Grupo">
                              <span className="dre-chevron">
                                {isGroupOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              </span>
                              <strong>{grp.label}</strong>
                              <span className="dre-group-count"> ({grp.lines.length})</span>
                            </td>
                            <td className="text-right" data-cell-label="Atual"><strong><Money value={grp.total} /></strong></td>
                            <td className="text-right dre-pct-col text-muted">{pct(grpPct)}</td>
                            {pm && <td className="text-right text-muted" data-cell-label="Anterior">{pmGrp ? <Money value={pmGrp.total} /> : "—"}</td>}
                            {py && <td className="text-right text-muted" data-cell-label="Ano ant.">{pyGrp ? <Money value={pyGrp.total} /> : "—"}</td>}
                          </tr>

                          {/* Category lines within group */}
                          {isGroupOpen && grp.lines.map((exp) => {
                            const catKey = exp.dreCategoryId ?? "__uncategorized__";
                            const isExpOpen = expandedExpense === catKey;
                            const expPct = safePct(exp.total, cur.revenue.grossAmount);
                            const pmExp = pm?.expenses.find((e) => e.dreCategoryId === exp.dreCategoryId);
                            const pyExp = py?.expenses.find((e) => e.dreCategoryId === exp.dreCategoryId);

                            return (
                              <Fragment key={catKey}>
                                <tr
                                  className={`dre-expense-row ${isExpOpen ? "dre-expanded" : ""}`}
                                  onClick={() => toggleDrill(exp.dreCategoryId)}
                                  style={{ cursor: "pointer" }}
                                >
                                  <td style={{ paddingLeft: 32 }} data-cell-label="Categoria">
                                    <span className="dre-chevron">
                                      {isExpOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                    </span>
                                    {exp.dreCategoryName}
                                  </td>
                                  <td className="text-right" data-cell-label="Atual"><Money value={exp.total} /></td>
                                  <td className="text-right dre-pct-col text-muted">{pct(expPct)}</td>
                                  {pm && <td className="text-right text-muted" data-cell-label="Anterior">{pmExp ? <Money value={pmExp.total} /> : "—"}</td>}
                                  {py && <td className="text-right text-muted" data-cell-label="Ano ant.">{pyExp ? <Money value={pyExp.total} /> : "—"}</td>}
                                </tr>

                                {isExpOpen && (
                                  <tr key={`${catKey}-drill`} className="dre-drill-row">
                                    <td colSpan={pm && py ? 5 : pm || py ? 4 : 3}>
                                      <DrillPanel
                                        rows={drillRows}
                                        loading={drillLoading}
                                        categories={categories}
                                        canEdit={canEdit}
                                        onCategoryChanged={() => { load(); setExpandedExpense(null); }}
                                        notify={(t, m) => setNotice({ tone: t, message: m })}
                                      />
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </Fragment>
                      );
                    })}

                    {/* Uncategorized expenses (not in any group) */}
                    {cur.expenses.filter((e) => e.dreCategoryId === null).length > 0 && (() => {
                      const uncatTotal = cur.expenses
                        .filter((e) => e.dreCategoryId === null)
                        .reduce((s, e) => s + e.total, 0);
                      const uncatKey = "__uncategorized__";
                      const isOpen = expandedExpense === uncatKey;
                      return (
                        <>
                          <tr
                            key={uncatKey}
                            className={`dre-expense-row ${isOpen ? "dre-expanded" : ""}`}
                            onClick={() => toggleDrill(null)}
                            style={{ cursor: "pointer" }}
                          >
                            <td style={{ paddingLeft: 16, fontStyle: "italic" }} data-cell-label="Categoria">
                              <span className="dre-chevron">{isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</span>
                              Não categorizadas
                            </td>
                            <td className="text-right" data-cell-label="Atual"><Money value={uncatTotal} /></td>
                            <td className="text-right dre-pct-col text-muted">{pct(safePct(uncatTotal, cur.revenue.grossAmount))}</td>
                            {pm && <td className="text-right text-muted" data-cell-label="Anterior">—</td>}
                            {py && <td className="text-right text-muted" data-cell-label="Ano ant.">—</td>}
                          </tr>
                          {isOpen && (
                            <tr key="uncat-drill" className="dre-drill-row">
                              <td colSpan={pm && py ? 5 : pm || py ? 4 : 3}>
                                <DrillPanel
                                  rows={drillRows}
                                  loading={drillLoading}
                                  categories={categories}
                                  canEdit={canEdit}
                                  onCategoryChanged={() => { load(); setExpandedExpense(null); }}
                                  notify={(t, m) => setNotice({ tone: t, message: m })}
                                />
                              </td>
                            </tr>
                          )}
                        </>
                      );
                    })()}

                    <DRETotal
                      label="(=) TOTAL DE DESPESAS"
                      cur={cur.totalExpenses}
                      base={cur.revenue.grossAmount}
                      pm={pm?.totalExpenses} py={py?.totalExpenses}
                      hasPm={!!pm} hasPy={!!py}
                      warning
                    />

                    {/* ── LUCRO OPERACIONAL ── */}
                    <DRETotal
                      label="(=) LUCRO OPERACIONAL"
                      cur={cur.ebitda}
                      base={cur.revenue.grossAmount}
                      pm={pm?.ebitda} py={py?.ebitda}
                      hasPm={!!pm} hasPy={!!py}
                      highlight strong
                    />
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Card component
// ─────────────────────────────────────────────

function DRECard({
  label, value, sub, signed, highlight, warn, pctOnly, delta, nota,
}: {
  label: string;
  value: number | null;
  sub: string;
  signed?: boolean;
  highlight?: boolean;
  warn?: boolean;
  pctOnly?: boolean;
  delta?: { valor: number | null; bomSeSobe: boolean; rotulo: string };
  nota?: string;
}) {
  const positive = value == null ? true : value >= 0;
  return (
    <div className={`dre-card${highlight ? " dre-card-highlight" : ""}${warn ? " dre-card-warn" : ""}`}>
      <div className="dre-card-label">{label}</div>
      {pctOnly ? (
        <div className={`dre-card-value${signed ? (positive ? " text-success" : " text-danger") : ""}`}>{sub}</div>
      ) : (
        <>
          <div className={`dre-card-value${signed ? (positive ? " text-success" : " text-danger") : ""}`}>
            <Money value={value} />
          </div>
          <div className="dre-card-sub">{sub}</div>
        </>
      )}
      {delta && delta.valor != null && (
        <div className={`dre-card-delta${Math.abs(delta.valor) < 0.05 ? "" : (delta.valor > 0) === delta.bomSeSobe ? " is-good" : " is-bad"}`}>
          {delta.valor > 0 ? "▲" : delta.valor < 0 ? "▼" : "="} {pct(Math.abs(delta.valor))}
          <span> vs {delta.rotulo}</span>
        </div>
      )}
      {nota && <div className="dre-card-delta"><span>{nota}</span></div>}
    </div>
  );
}

// ─────────────────────────────────────────────
// DRE table sub-components
// ─────────────────────────────────────────────

function DREGroup({ label }: { label: string }) {
  return (
    <tr className="dre-group-row">
      <td colSpan={5}>{label}</td>
    </tr>
  );
}

type DetalheLinha = {
  aberto: boolean;
  onToggle: () => void;
  loading: boolean;
  dados: DRELinhaDetalhe | null;
};

function DRERow({
  label, cur, base, pm, py, hasPm, hasPy, negative, detalhe, recortada, currentLabel = "Atual", prevMonthLabel = "Anterior", prevYearLabel = "Ano ant.",
}: {
  recortada?: boolean;
  label: string; cur: number; base: number;
  pm?: number; py?: number;
  hasPm: boolean; hasPy: boolean;
  negative?: boolean;
  detalhe?: DetalheLinha;
  currentLabel?: string;
  prevMonthLabel?: string;
  prevYearLabel?: string;
}) {
  const pctVal = safePct(Math.abs(cur), base);
  const colunas = 3 + (hasPm ? 1 : 0) + (hasPy ? 1 : 0);
  return (
    <>
      <tr
        className={`dre-row${recortada ? " dre-row--recorte" : ""}${detalhe ? " dre-expense-row" : ""}${detalhe?.aberto ? " dre-expanded" : ""}`}
        onClick={detalhe?.onToggle}
        style={detalhe ? { cursor: "pointer" } : undefined}
      >
        <td data-cell-label="Linha">
          {detalhe && (
            <span className="dre-chevron">{detalhe.aberto ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</span>
          )}
          {label.trimStart()}
        </td>
        <td data-cell-label={currentLabel} className={`text-right${negative && cur < 0 ? " text-danger" : ""}`}><Money value={Math.abs(cur)} /></td>
        <td className="text-right dre-pct-col text-muted">{pct(pctVal)}</td>
        {hasPm && <td data-cell-label={prevMonthLabel} className="text-right text-muted"><Money value={pm != null ? Math.abs(pm) : null} /></td>}
        {hasPy && <td data-cell-label={prevYearLabel} className="text-right text-muted"><Money value={py != null ? Math.abs(py) : null} /></td>}
      </tr>
      {detalhe?.aberto && (
        <tr className="dre-drill-row">
          <td colSpan={colunas}><LinhaDetalhePanel loading={detalhe.loading} dados={detalhe.dados} /></td>
        </tr>
      )}
    </>
  );
}

function contarLancamentos(n: number): string {
  return `${n} ${n === 1 ? "lançamento" : "lançamentos"}`;
}

function LinhaDetalhePanel({ loading, dados }: { loading: boolean; dados: DRELinhaDetalhe | null }) {
  if (loading || !dados) return <p className="text-muted dre-drill-state">Carregando...</p>;
  if (dados.itens.length === 0) return <p className="text-muted" style={{ padding: "10px 0" }}>Nenhum lançamento encontrado.</p>;
  return (
    <div className="dre-drill-panel">
      <div className="dre-drill-panel__header">
        <span className="dre-drill-panel__title">O que compõe esta linha</span>
        <span className="dre-drill-panel__count">{contarLancamentos(dados.itens.length)}
          <span className="dre-drill-panel__total"> · total <Money value={dados.total} /></span>
        </span>
      </div>
      <table className="data-table dre-drill-table dre-drill-compact" style={{ margin: "4px 0" }}>
        <thead>
          <tr>
            <th>Descrição</th>
            <th className="text-center">Data</th>
            <th className="text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          {dados.itens.map((i) => (
            <tr key={i.id}>
              <td className="dd-nome">
                <div>{i.titulo}</div>
                {i.subtitulo && <div className="text-muted" style={{ fontSize: "0.8em" }}>{i.subtitulo}</div>}
              </td>
              <td className="text-center dd-tipo">{i.data ? formatDate(i.data) : "—"}</td>
              <td className="text-right dd-valor"><Money value={i.valor} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}><strong>Total</strong></td>
            <td className="text-right"><strong><Money value={dados.total} /></strong></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function DRETotal({
  label, cur, base, pm, py, hasPm, hasPy, highlight, warning, strong, recortada, currentLabel = "Atual", prevMonthLabel = "Anterior", prevYearLabel = "Ano ant.",
}: {
  recortada?: boolean;
  label: string; cur: number; base: number;
  pm?: number; py?: number;
  hasPm?: boolean; hasPy?: boolean;
  highlight?: boolean; warning?: boolean; strong?: boolean;
  currentLabel?: string;
  prevMonthLabel?: string;
  prevYearLabel?: string;
}) {
  const cls = highlight ? "dre-total-highlight" : warning ? "dre-total-warning" : "dre-total";
  const pctVal = safePct(Math.abs(cur), base);
  return (
    <tr className={`${cls}${recortada ? " dre-row--recorte" : ""}`}>
      <td data-cell-label="Linha"><strong>{label}</strong></td>
      <td data-cell-label={currentLabel} className={`text-right ${colorClass(cur)}`}><strong><Money value={cur} /></strong></td>
      <td className="text-right dre-pct-col"><span className={`dre-pct${strong ? " dre-pct-strong" : ""}`}>{pct(pctVal)}</span></td>
      {hasPm && <td data-cell-label={prevMonthLabel} className="text-right text-muted"><Money value={pm} /></td>}
      {hasPy && <td data-cell-label={prevYearLabel} className="text-right text-muted"><Money value={py} /></td>}
    </tr>
  );
}

// ─────────────────────────────────────────────
// Drill panel
// ─────────────────────────────────────────────

function DrillPanel({
  rows, loading, categories, canEdit, onCategoryChanged, notify,
}: {
  rows: DrillRow[]; loading: boolean; categories: DRECategory[];
  canEdit: boolean;
  onCategoryChanged: () => void;
  notify: (tone: "success" | "error", message: string) => void;
}) {
  const [assigning, setAssigning] = useState<string | null>(null);

  async function handleAssign(installmentId: string, catId: string | null) {
    setAssigning(installmentId);
    try {
      await assignDRECategory(installmentId, catId);
      onCategoryChanged();
      notify("success", "Categoria atualizada.");
    } catch {
      notify("error", "Erro ao atualizar categoria.");
    } finally {
      setAssigning(null);
    }
  }

  if (loading) return <p className="text-muted dre-drill-state">Carregando...</p>;
  if (rows.length === 0) return <p className="text-muted" style={{ padding: "10px 0" }}>Nenhum lançamento encontrado.</p>;

  return (
    <div className="dre-drill-panel">
      <div className="dre-drill-panel__header">
        <span className="dre-drill-panel__title">Detalhes da categoria</span>
        <span className="dre-drill-panel__count">{contarLancamentos(rows.length)}
          <span className="dre-drill-panel__total"> · total <Money value={rows.reduce((s, r) => s + r.effectiveAmount, 0)} /></span>
        </span>
      </div>
      <table className="data-table dre-drill-table dre-drill-compact" style={{ margin: "4px 0" }}>
      <thead>
        <tr>
          <th>Fornecedor / Pessoa</th>
          <th>NF / Tipo</th>
          <th className="text-center">Vencimento</th>
          <th className="text-center">Pagamento</th>
          <th className="text-right">Valor</th>
          <th>Status</th>
          {canEdit && <th>Categoria DRE</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.installmentId}>
            <td className="dd-nome">
              <div>{r.supplierName}</div>
              {r.purchaseNumber && <div className="text-muted" style={{ fontSize: "0.8em" }}>{r.origem === "EXTRA" ? "Pagamento" : "Pedido"}: {r.purchaseNumber}</div>}
            </td>
            <td className="dd-tipo">{r.origem === "ITEM" ? <><span className="text-muted">{r.produto}</span>{r.invoiceNumber ? <span className="text-muted"> · NF {r.invoiceNumber}</span> : null}</> : r.origem === "GUIA" ? <span className="text-muted">{r.tipoGuia}</span> : r.origem === "FOLHA" ? <span className="text-muted">{TIPO_FOLHA_LABEL[r.tipoFolha ?? ""] ?? r.tipoFolha}{r.periodoFolha ? ` · ${r.periodoFolha}` : ""}</span> : r.origem === "EXTRA" ? <span className="text-muted">Diária extra</span> : <>{r.invoiceNumber ?? "—"}{r.installment != null ? <span className="text-muted"> ({r.installment}ª parc.)</span> : null}</>}</td>
            <td className="text-center dd-venc">{r.dueDate ? formatDate(r.dueDate) : "—"}</td>
            <td className="text-center dd-pago">{r.paidDate ? formatDate(r.paidDate) : "—"}</td>
            <td className="text-right dd-valor">
              <Money value={r.effectiveAmount} />
              {r.origem === "FOLHA" && (r.gorjetaAbatida ?? 0) > 0 && (
                <div className="text-muted" style={{ fontSize: "0.78em", lineHeight: 1.35 }}>
                  <div>lançado <Money value={r.amount} /></div>
                  <div>− gorjeta <Money value={r.gorjetaAbatida} /></div>
                </div>
              )}
            </td>
            <td className="dd-status">
              <span className={`badge ${r.status === "PAID" || r.status === "PAID_LATE" ? "badge-success" : r.status === "OVERDUE" ? "badge-error" : "badge-neutral"}`}>
                {statusLabel(r.status)}
              </span>
            </td>
            {canEdit && r.origem === "EXTRA" && <td className="text-muted dd-origem">Extras / Diárias</td>}
            {canEdit && r.origem === "FOLHA" && <td className="text-muted dd-origem">Folha</td>}
            {canEdit && r.origem === "GUIA" && <td className="text-muted dd-origem">Guia de imposto</td>}
            {canEdit && r.origem === "ITEM" && <td className="text-muted dd-origem">Pelo produto</td>}
            {canEdit && !r.origem && (
              <td className="dd-categoria">
                <select
                  value={r.dreCategoryId ?? ""}
                  disabled={assigning === r.installmentId}
                  onChange={(e) => handleAssign(r.installmentId, e.target.value || null)}
                  style={{ fontSize: "0.85em", minWidth: 140 }}
                >
                  <option value="">Não categorizada</option>
                  <DRECategoryOptions categories={categories} />
                </select>
              </td>
            )}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={canEdit ? 4 : 3}><strong>Total</strong></td>
          <td className="text-right"><strong><Money value={rows.reduce((s, r) => s + r.effectiveAmount, 0)} /></strong></td>
          <td colSpan={canEdit ? 2 : 1}></td>
        </tr>
      </tfoot>
      </table>
    </div>
  );
}

// ─────────────────────────────────────────────
// Classify panel — classificar despesas não categorizadas
// ─────────────────────────────────────────────

function ClassifyPanel({
  periodo,
  categories, canEdit, notify, onClassified,
}: {
  periodo: PeriodoDre;
  categories: DRECategory[];
  canEdit: boolean;
  notify: (tone: "success" | "error", message: string) => void;
  onClassified: () => void;
}) {
  const fmt = useFormatCurrency();
  const [rows, setRows] = useState<DREPendingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalAmount, setTotalAmount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"amount_desc" | "amount_asc" | "date_desc" | "date_asc">("amount_desc");
  const [typeFilter, setTypeFilter] = useState<"operational" | "cmv" | "all">("operational");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCatId, setBulkCatId] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showCmvConfirm, setShowCmvConfirm] = useState(false);
  const [pendingCmvPayload, setPendingCmvPayload] = useState<{ ids: string[]; catId: string; cmvCount: number } | null>(null);
  const searchRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Indexar categorias por nome para sugestões
  const catByName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));

  const periodParams = () => consultaDoPeriodo(periodo);

  async function load(q?: string, s?: string, t?: string) {
    setLoading(true);
    try {
      const result = await getDREPending({
        ...periodParams(),
        search: q ?? search,
        sort: (s ?? sort) as "amount_desc" | "amount_asc" | "date_desc" | "date_asc",
        type: (t ?? typeFilter) as "operational" | "cmv" | "all",
        perPage: 200,
      });
      setRows(result.rows);
      setTotal(result.total);
      setTotalAmount(result.totalAmount);
      setSelected(new Set());
    } catch {
      notify("error", "Erro ao carregar pendências.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [periodo, typeFilter]);

  function handleSearchChange(v: string) {
    setSearch(v);
    if (searchRef.current) clearTimeout(searchRef.current);
    searchRef.current = setTimeout(() => load(v), 400);
  }

  function handleSortChange(v: string) {
    setSort(v as "amount_desc");
    load(search, v);
  }

  function handleTypeChange(t: "operational" | "cmv" | "all") {
    setTypeFilter(t);
    setSearch("");
    setSelected(new Set());
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selected.size === rows.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(rows.map((r) => r.installmentId)));
    }
  }

  function selectBySupplier(name: string) {
    setSelected(new Set(rows.filter((r) => r.supplierName === name).map((r) => r.installmentId)));
  }

  async function doBulkAssign(ids: string[], catId: string, allowCmv: boolean) {
    setBulkSaving(true);
    try {
      const result = await bulkAssignDRECategory(ids, catId, allowCmv);
      notify("success", `${result.updated} lançamento(s) categorizados.`);
      setBulkCatId("");
      setSelected(new Set());
      setShowCmvConfirm(false);
      setPendingCmvPayload(null);
      await load();
      onClassified();
    } catch {
      notify("error", "Erro ao salvar em lote.");
    } finally {
      setBulkSaving(false);
    }
  }

  async function handleBulkAssign() {
    if (!bulkCatId || selected.size === 0) return;
    const selectedRows = rows.filter((r) => selected.has(r.installmentId));
    const cmvItems = selectedRows.filter((r) => r.includedInCmv);
    if (cmvItems.length > 0) {
      setPendingCmvPayload({ ids: Array.from(selected), catId: bulkCatId, cmvCount: cmvItems.length });
      setShowCmvConfirm(true);
      return;
    }
    await doBulkAssign(Array.from(selected), bulkCatId, false);
  }

  async function confirmCmvBulk() {
    if (!pendingCmvPayload) return;
    await doBulkAssign(pendingCmvPayload.ids, pendingCmvPayload.catId, true);
  }

  async function handleSingleAssign(installmentId: string, catId: string | null) {
    setSavingId(installmentId);
    try {
      await assignDRECategory(installmentId, catId);
      await load();
      onClassified();
    } catch {
      notify("error", "Erro ao atualizar categoria.");
    } finally {
      setSavingId(null);
    }
  }

  async function handleApplySuggestions() {
    // CMV items já têm suggestedCategoryName = null, são excluídos automaticamente
    const toApply = rows.filter(
      (r) => selected.has(r.installmentId) && r.suggestedCategoryName && !r.includedInCmv
    );
    if (toApply.length === 0) {
      notify("error", "Nenhum selecionado tem sugestão automática (itens CMV são excluídos).");
      return;
    }
    setBulkSaving(true);
    let applied = 0;
    try {
      const byCat = new Map<string, string[]>();
      for (const r of toApply) {
        const cat = catByName.get(r.suggestedCategoryName!.toLowerCase());
        if (!cat) continue;
        if (!byCat.has(cat.id)) byCat.set(cat.id, []);
        byCat.get(cat.id)!.push(r.installmentId);
      }
      for (const [catId, ids] of byCat) {
        const result = await bulkAssignDRECategory(ids, catId, false);
        applied += result.updated;
      }
      notify("success", `${applied} sugestão(ões) aplicada(s).`);
      setSelected(new Set());
      await load();
      onClassified();
    } catch {
      notify("error", "Erro ao aplicar sugestões.");
    } finally {
      setBulkSaving(false);
    }
  }

  const allChecked = rows.length > 0 && selected.size === rows.length;
  const someChecked = selected.size > 0 && !allChecked;

  const selectedHaveSuggestions = rows.filter(
    (r) => selected.has(r.installmentId) && !r.includedInCmv && r.suggestedCategoryName && catByName.has(r.suggestedCategoryName.toLowerCase())
  ).length;

  const periodLabel = rotuloDoPeriodo(periodo);

  const TYPE_LABELS: Record<string, string> = {
    operational: "Despesas operacionais",
    cmv: "Compras / CMV",
    all: "Todos",
  };

  return (
    <div className="stack">
      {/* ── Cabeçalho com totais ── */}
      <div className="dre-filter-bar">
        <div className="dre-filter-left" style={{ flexWrap: "wrap", gap: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>Período: {periodLabel}</span>
          {!loading && (
            <span className="badge badge-neutral" style={{ fontSize: 13 }}>
              {total} lançamento{total !== 1 ? "s" : ""} não categorizados
              {total > 0 && ` · ${fmt(totalAmount)}`}
            </span>
          )}
        </div>
        <div className="dre-filter-right">
          <button type="button" className="btn-icon" onClick={() => load()} title="Atualizar">
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* ── Filtro tipo: operacional / CMV / todos ── */}
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <span className="text-muted" style={{ fontSize: 12 }}>Mostrar:</span>
        {(["operational", "cmv", "all"] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={typeFilter === t ? "btn-primary" : "btn-secondary"}
            style={{ fontSize: "0.8em", padding: "3px 12px" }}
            onClick={() => handleTypeChange(t)}
          >
            {TYPE_LABELS[t]}
          </button>
        ))}
        {typeFilter === "operational" && (
          <span className="text-muted" style={{ fontSize: 11, fontStyle: "italic" }}>
            (compras de estoque excluídas para evitar dupla contagem no CMV)
          </span>
        )}
        {typeFilter === "cmv" && (
          <span className="badge badge-warning" style={{ fontSize: 11 }}>
            Atenção: classificar itens CMV como despesa causará dupla contagem no DRE
          </span>
        )}
      </div>

      {/* ── Barra de busca + ordenação ── */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: 1, minWidth: 200 }}>
          <Search size={14} style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)" }} />
          <input
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Buscar fornecedor..."
            style={{ paddingLeft: 28, width: "100%" }}
          />
        </div>
        <select value={sort} onChange={(e) => handleSortChange(e.target.value)} style={{ minWidth: 160 }}>
          <option value="amount_desc">Maior valor primeiro</option>
          <option value="amount_asc">Menor valor primeiro</option>
          <option value="date_desc">Data mais recente</option>
          <option value="date_asc">Data mais antiga</option>
        </select>
      </div>

      {/* ── Dialog de confirmação CMV ── */}
      {showCmvConfirm && pendingCmvPayload && (
        <div style={{ background: "rgba(210,70,70,0.08)", border: "1px solid rgba(210,70,70,0.35)", borderRadius: 6, padding: "14px 16px" }}>
          <div style={{ fontWeight: 700, color: "#c8380a", marginBottom: 8 }}>
            Risco de dupla contagem no DRE
          </div>
          <p style={{ fontSize: 13, marginBottom: 12 }}>
            <strong>{pendingCmvPayload.cmvCount} parcela(s)</strong> selecionada(s) pertencem a compras de estoque que <strong>já entram no CMV</strong>.
            Classificá-las como despesa operacional fará com que o custo apareça duas vezes no DRE.
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => { setShowCmvConfirm(false); setPendingCmvPayload(null); }}
              disabled={bulkSaving}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ background: "#c8380a", borderColor: "#c8380a" }}
              onClick={confirmCmvBulk}
              disabled={bulkSaving}
            >
              {bulkSaving ? "Salvando..." : "Confirmar mesmo assim"}
            </button>
          </div>
        </div>
      )}

      {/* ── Barra de ação em lote ── */}
      {canEdit && !showCmvConfirm && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", background: "var(--color-surface-2)", padding: "8px 12px", borderRadius: 6, border: "1px solid var(--color-border)" }}>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {selected.size === 0 ? "Selecione lançamentos para classificar em lote" : `${selected.size} selecionado(s)`}
          </span>
          {selected.size > 0 && (
            <>
              <select
                value={bulkCatId}
                onChange={(e) => setBulkCatId(e.target.value)}
                style={{ minWidth: 200, fontSize: "0.85em" }}
              >
                <option value="">Escolha a categoria...</option>
                <DRECategoryOptions categories={categories} />
              </select>
              <button
                type="button"
                className="btn-primary"
                onClick={handleBulkAssign}
                disabled={!bulkCatId || bulkSaving}
                style={{ fontSize: "0.85em" }}
              >
                {bulkSaving ? "Salvando..." : "Classificar selecionados"}
              </button>
              {selectedHaveSuggestions > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleApplySuggestions}
                  disabled={bulkSaving}
                  style={{ fontSize: "0.85em" }}
                  title={`Aplicar sugestão automática a ${selectedHaveSuggestions} lançamento(s) operacionais`}
                >
                  <Wand2 size={13} /> Aplicar sugestões ({selectedHaveSuggestions})
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Tabela ── */}
      {loading ? (
        <p className="text-muted" style={{ padding: "24px 0", textAlign: "center" }}>Carregando...</p>
      ) : rows.length === 0 ? (
        <div style={{ padding: "40px 0", textAlign: "center" }}>
          {total === 0 ? (
            <>
              <p style={{ fontWeight: 600, marginBottom: 8 }}>
                {typeFilter === "operational" ? "Todas as despesas operacionais estão categorizadas!" : "Nenhum item encontrado nesta categoria."}
              </p>
              <p className="text-muted">
                {typeFilter === "operational"
                  ? `Nenhuma despesa operacional pendente para ${periodLabel}.`
                  : `Nenhum lançamento de ${TYPE_LABELS[typeFilter].toLowerCase()} pendente para ${periodLabel}.`}
              </p>
            </>
          ) : (
            <p className="text-muted">Nenhum resultado para "{search}".</p>
          )}
        </div>
      ) : (
        <div className="dre-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                {canEdit && (
                  <th style={{ width: 32 }}>
                    <input
                      type="checkbox"
                      checked={allChecked}
                      ref={(el) => { if (el) el.indeterminate = someChecked; }}
                      onChange={toggleSelectAll}
                      style={{ width: "auto", cursor: "pointer" }}
                    />
                  </th>
                )}
                <th>Fornecedor</th>
                <th>NF / Pedido</th>
                <th className="text-center">Vencimento</th>
                <th className="text-center">Pagamento</th>
                <th>Forma pagto.</th>
                <th className="text-right">Valor</th>
                <th>Status</th>
                {canEdit && <th style={{ minWidth: 200 }}>Categoria DRE</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isSelected = selected.has(r.installmentId);
                const sugCat = !r.includedInCmv && r.suggestedCategoryName
                  ? catByName.get(r.suggestedCategoryName.toLowerCase())
                  : undefined;
                return (
                  <tr key={r.installmentId} className={isSelected ? "dre-row-selected" : ""}>
                    {canEdit && (
                      <td>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(r.installmentId)}
                          style={{ width: "auto", cursor: "pointer" }}
                        />
                      </td>
                    )}
                    <td>
                      <div style={{ fontWeight: 500 }}>{r.supplierName}</div>
                      {r.includedInCmv && (
                        <span className="badge badge-warning" style={{ fontSize: "0.72em", marginTop: 2 }}>
                          Já entra no CMV
                        </span>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          className="btn-link"
                          style={{ fontSize: "0.75em", padding: 0, display: "block", marginTop: 2 }}
                          onClick={() => selectBySupplier(r.supplierName)}
                        >
                          Selecionar todos deste
                        </button>
                      )}
                    </td>
                    <td className="text-muted" style={{ fontSize: "0.85em" }}>
                      {r.invoiceNumber ?? "—"}
                      {r.purchaseNumber && <div>Ped: {r.purchaseNumber}</div>}
                    </td>
                    <td className="text-center">{r.dueDate ? formatDate(r.dueDate) : "—"}</td>
                    <td className="text-center">{r.paidDate ? formatDate(r.paidDate) : "—"}</td>
                    <td className="text-muted" style={{ fontSize: "0.85em" }}>{r.paymentMethod ?? "—"}</td>
                    <td className="text-right" style={{ fontWeight: 500 }}><Money value={r.effectiveAmount} /></td>
                    <td>
                      <span className={`badge ${r.status === "PAID" || r.status === "PAID_LATE" ? "badge-success" : r.status === "OVERDUE" ? "badge-error" : "badge-neutral"}`}>
                        {statusLabel(r.status)}
                      </span>
                    </td>
                    {canEdit && (
                      <td>
                        {r.includedInCmv ? (
                          <span className="text-muted" style={{ fontSize: "0.8em", fontStyle: "italic" }}>
                            Compra de estoque — já está no CMV
                          </span>
                        ) : (
                          <>
                            {sugCat && (
                              <div style={{ marginBottom: 4 }}>
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  style={{ fontSize: "0.75em", padding: "2px 8px" }}
                                  disabled={savingId === r.installmentId}
                                  onClick={() => handleSingleAssign(r.installmentId, sugCat.id)}
                                  title={`Sugestão automática: ${sugCat.name}`}
                                >
                                  <Wand2 size={11} /> {sugCat.name}
                                </button>
                              </div>
                            )}
                            <select
                              value=""
                              disabled={savingId === r.installmentId}
                              onChange={(e) => { if (e.target.value) handleSingleAssign(r.installmentId, e.target.value); }}
                              style={{ fontSize: "0.82em", minWidth: 160 }}
                            >
                              <option value="">— Escolha —</option>
                              <DRECategoryOptions categories={categories} />
                            </select>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={canEdit ? 6 : 5}><strong>Total ({total} lançamentos)</strong></td>
                <td className="text-right"><strong><Money value={totalAmount} /></strong></td>
                <td colSpan={canEdit ? 2 : 1}></td>
              </tr>
            </tfoot>
          </table>
          {total > rows.length && (
            <p className="text-muted" style={{ textAlign: "center", padding: "8px 0", fontSize: 13 }}>
              Mostrando {rows.length} de {total}. Refine a busca para ver mais.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Categories panel
// ─────────────────────────────────────────────

const emptyCategory = { id: "", name: "", dreGroup: "DESPESAS_OPERACIONAIS", sortOrder: 0, notes: "" };

function CategoriesPanel({
  categories, canEdit, isAdmin, onSaved, onSeed, notify,
}: {
  categories: DRECategory[];
  canEdit: boolean;
  isAdmin: boolean;
  onSaved: () => void;
  onSeed: () => void;
  notify: (tone: "success" | "error", message: string) => void;
}) {
  const [form, setForm] = useState(emptyCategory);
  const [seeding, setSeeding] = useState(false);

  function setField(key: keyof typeof form, value: string | number) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit() {
    if (!form.name.trim()) return;
    try {
      await saveDRECategoryApi(form);
      setForm(emptyCategory);
      onSaved();
      notify("success", form.id ? "Categoria atualizada." : "Categoria criada.");
    } catch (e) {
      notify("error", e instanceof Error ? e.message : "Erro ao salvar.");
    }
  }

  async function handleSeed() {
    setSeeding(true);
    try { await onSeed(); } finally { setSeeding(false); }
  }

  return (
    <div className="stack">
      {isAdmin && (
        <div className="dre-seed-bar">
          <span className="text-muted" style={{ fontSize: 13 }}>
            Cria automaticamente as categorias gerenciais baseadas na planilha do restaurante.
          </span>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleSeed}
            disabled={seeding}
            title="Criar categorias padrão"
          >
            <Wand2 size={14} /> {seeding ? "Criando..." : "Seed categorias padrão"}
          </button>
        </div>
      )}

      {canEdit && (
        <div className="form-grid">
          <div className="form-group">
            <label>Nome *</label>
            <input value={form.name} onChange={(e) => setField("name", e.target.value)} placeholder="Ex: Folha de Pessoal" />
          </div>
          <div className="form-group">
            <label>Grupo DRE</label>
            <select value={form.dreGroup} onChange={(e) => setField("dreGroup", e.target.value)}>
              {DRE_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Ordem</label>
            <input type="number" inputMode="numeric" value={form.sortOrder} onChange={(e) => setField("sortOrder", Number(e.target.value))} />
          </div>
          <div className="form-group" style={{ alignSelf: "flex-end" }}>
            <button type="button" className="btn-primary" onClick={handleSubmit}>
              {form.id ? "Salvar" : <><Plus size={14} /> Criar</>}
            </button>
            {form.id && (
              <button type="button" className="btn-secondary" style={{ marginLeft: 8 }} onClick={() => setForm(emptyCategory)}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      <table className="data-table">
        <thead>
          <tr>
            <th>Ordem</th>
            <th>Nome</th>
            <th>Grupo DRE</th>
            <th>Status</th>
            {canEdit && <th></th>}
          </tr>
        </thead>
        <tbody>
          {categories
            .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
            .map((cat) => (
              <tr key={cat.id}>
                <td>{cat.sortOrder}</td>
                <td><strong>{cat.name}</strong></td>
                <td className="text-muted">{DRE_GROUPS.find((g) => g.value === cat.dreGroup)?.label ?? cat.dreGroup}</td>
                <td>
                  {cat.isActive
                    ? <span className="badge badge-success">Ativo</span>
                    : <span className="badge badge-error">Inativo</span>}
                </td>
                {canEdit && (
                  <td>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setForm({ id: cat.id, name: cat.name, dreGroup: cat.dreGroup, sortOrder: cat.sortOrder, notes: cat.notes ?? "" })}
                    >
                      Editar
                    </button>
                  </td>
                )}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

