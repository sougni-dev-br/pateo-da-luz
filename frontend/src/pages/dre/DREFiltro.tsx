import { ChevronLeft, ChevronRight, Download, RefreshCw } from "lucide-react";
import { Button, IconButton } from "../../design-system";
import { andarPeriodo, MESES, MODOS, rotuloDoPeriodo, type FilterMode, type PeriodoDre } from "./periodo";

type Props = {
  periodo: PeriodoDre;
  onChange: (p: PeriodoDre) => void;
  comparatives: boolean;
  onComparatives: (v: boolean) => void;
  onReload: () => void;
  onExport: () => void;
  exportDisabled: boolean;
  exportLabel: string;
};

export function DREFiltro({ periodo, onChange, comparatives, onComparatives, onReload, onExport, exportDisabled, exportLabel }: Props) {
  const anoAtual = new Date().getFullYear();
  const anos = Array.from({ length: 5 }, (_, i) => anoAtual - i);
  const set = (parte: Partial<PeriodoDre>) => onChange({ ...periodo, ...parte });

  return (
    <div className="dre-period-bar">
      <div className="dre-segmented" role="group" aria-label="Tipo de período">
        {MODOS.map((m) => (
          <button
            key={m.value}
            type="button"
            className={`dre-segment${periodo.mode === m.value ? " is-active" : ""}`}
            aria-pressed={periodo.mode === m.value}
            onClick={() => set({ mode: m.value as FilterMode })}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="dre-filter-row">
        {periodo.mode !== "range" ? (
          <div className="dre-period-nav">
            <IconButton icon={<ChevronLeft size={16} />} label="Período anterior" onClick={() => onChange(andarPeriodo(periodo, -1))} />
            {periodo.mode === "month" && (
              <select aria-label="Mês" value={periodo.month} onChange={(e) => set({ month: Number(e.target.value) })}>
                {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            )}
            {periodo.mode === "quarter" && (
              <select aria-label="Trimestre" value={periodo.quarter} onChange={(e) => set({ quarter: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((q) => <option key={q} value={q}>{q}º trimestre</option>)}
              </select>
            )}
            {periodo.mode === "semester" && (
              <select aria-label="Semestre" value={periodo.semester} onChange={(e) => set({ semester: Number(e.target.value) })}>
                {[1, 2].map((s) => <option key={s} value={s}>{s}º semestre</option>)}
              </select>
            )}
            <select aria-label="Ano" value={periodo.year} onChange={(e) => set({ year: Number(e.target.value) })}>
              {(anos.includes(periodo.year) ? anos : [periodo.year, ...anos]).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <IconButton icon={<ChevronRight size={16} />} label="Próximo período" onClick={() => onChange(andarPeriodo(periodo, 1))} />
          </div>
        ) : (
          <div className="dre-filter-period dre-filter-period-range">
            <input type="date" aria-label="Início" value={periodo.from} onChange={(e) => set({ from: e.target.value })} />
            <span className="text-muted" style={{ alignSelf: "center", whiteSpace: "nowrap" }}>até</span>
            <input type="date" aria-label="Fim" value={periodo.to} onChange={(e) => set({ to: e.target.value })} />
            <button type="button" className="btn-secondary" onClick={onReload}>Aplicar</button>
          </div>
        )}

        <label className="dre-comparatives-label">
          <input type="checkbox" checked={comparatives} onChange={(e) => onComparatives(e.target.checked)} style={{ width: "auto", cursor: "pointer" }} />
          Comparativos
        </label>

        <div className="dre-filter-right">
          <IconButton icon={<RefreshCw size={16} />} label="Atualizar DRE" onClick={onReload} />
          <Button variant="secondary" size="sm" leadingIcon={<Download size={14} />} onClick={onExport} disabled={exportDisabled}>
            {exportLabel}
          </Button>
        </div>
      </div>

      <p className="dre-period-caption">
        <strong>{rotuloDoPeriodo(periodo)}</strong>
        {periodo.mode === "range"
          ? " · soma pela data da compra, não por competência. Para o número do fechamento, use Mês."
          : " · por competência, como no Fechamento Contábil."}
      </p>
    </div>
  );
}
