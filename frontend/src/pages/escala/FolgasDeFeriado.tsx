import { ChevronDown, ChevronRight, Minus, Plus } from "lucide-react";
import { useState } from "react";
import type { CSSProperties } from "react";

// "Folgas de feriado a tirar": quem tem saldo (feriado trabalhado ainda não compensado), de onde ele vem e
// quem tirou folga de feriado sem saldo. O saldo é calculado pelo servidor ao abrir a Escala (ajuste manual +
// feriados trabalhados − folgas de feriado marcadas); marcas novas entram ao salvar.

export type SaldoFeriadoPessoa = { id: string; nome: string; saldo: number; trabalhados: string[]; tiradas: string[] };

type Props = {
  pessoas: SaldoFeriadoPessoa[];
  podeEditar: boolean;
  onAjustar: (employeeId: string, delta: number) => void;
  /** Começa só com o total (tela cheia). */
  recolhidaDeInicio?: boolean;
};

const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** De onde vem o saldo, em texto: feriados trabalhados, folgas tiradas e o ajuste manual (o que sobra da conta). */
function origemDoSaldo(p: SaldoFeriadoPessoa): string {
  const partes: string[] = [];
  if (p.saldo < 0) partes.push("tirou sem saldo");
  if (p.trabalhados.length > 0) partes.push(`trabalhou ${p.trabalhados.map(diaMes).join(", ")}`);
  if (p.tiradas.length > 0) partes.push(`tirou ${p.tiradas.map(diaMes).join(", ")}`);
  const manual = p.saldo - p.trabalhados.length + p.tiradas.length;
  if (manual !== 0) partes.push(`ajuste manual ${manual > 0 ? "+" : ""}${manual}`);
  return partes.join(" · ");
}

const botao: CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, padding: 0,
  border: "1px solid var(--border)", borderRadius: 6, background: "transparent", color: "inherit", cursor: "pointer",
};

export function FolgasDeFeriado({ pessoas, podeEditar, onAjustar, recolhidaDeInicio = false }: Props) {
  const [aberta, setAberta] = useState(!recolhidaDeInicio);
  const comSaldo = pessoas.filter((p) => p.saldo !== 0).sort((a, b) => b.saldo - a.saldo || a.nome.localeCompare(b.nome));
  const aTirar = comSaldo.filter((p) => p.saldo > 0);
  const total = aTirar.reduce((s, p) => s + p.saldo, 0);
  const negativos = comSaldo.length - aTirar.length;

  return (
    <section aria-labelledby="folgas-feriado-titulo" style={{ margin: "0 0 10px", padding: "8px 12px", border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface, transparent)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h3 id="folgas-feriado-titulo" style={{ margin: 0, fontSize: 13.5, fontWeight: 700 }}>Folgas de feriado a tirar</h3>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
          {total} folga(s) · {aTirar.length} pessoa(s){negativos > 0 ? ` · ${negativos} com folga tirada sem saldo` : ""}
        </span>
        {comSaldo.length > 0 && (
          <button
            type="button"
            onClick={() => setAberta((v) => !v)}
            aria-expanded={aberta}
            style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4, padding: 0, border: 0, background: "transparent", font: "inherit", fontSize: 12.5, color: "inherit", cursor: "pointer", textDecoration: "underline" }}
          >
            {aberta ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {aberta ? "recolher" : "ver quem"}
          </button>
        )}
      </div>

      {comSaldo.length === 0 ? (
        <div style={{ marginTop: 4, fontSize: 12.5, color: "var(--muted)" }}>Ninguém tem folga de feriado a tirar.</div>
      ) : aberta && (
        <>
          <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0, display: "grid", gap: 4 }}>
            {comSaldo.map((p) => (
              <li key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12.5 }}>
                {podeEditar && (
                  <button type="button" style={botao} aria-label={`Menos uma folga de feriado para ${p.nome}`} onClick={() => onAjustar(p.id, -1)}><Minus size={11} /></button>
                )}
                <strong
                  style={{ minWidth: 22, textAlign: "center", color: p.saldo < 0 ? "var(--danger, #b00)" : "inherit" }}
                  title={p.saldo < 0 ? "Folga de feriado tirada sem saldo — confira" : undefined}
                >{p.saldo}</strong>
                {podeEditar && (
                  <button type="button" style={botao} aria-label={`Mais uma folga de feriado para ${p.nome}`} onClick={() => onAjustar(p.id, 1)}><Plus size={11} /></button>
                )}
                <span style={{ fontWeight: 600 }}>{p.nome}</span>
                <span style={{ color: "var(--muted)" }}>{origemDoSaldo(p)}</span>
              </li>
            ))}
          </ul>
          <div style={{ marginTop: 5, fontSize: 11.5, color: "var(--muted)" }}>
            Marque a folga com FF na escala. O saldo conta os feriados trabalhados desde 01/10/2026 e o ajuste manual (+/−), e atualiza ao salvar.
          </div>
        </>
      )}
    </section>
  );
}
