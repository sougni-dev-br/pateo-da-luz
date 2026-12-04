import { Pencil, ReceiptText, Settings2, Trash2 } from "lucide-react";
import { Fragment, type CSSProperties, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { TipComputation, TipComputedParticipant } from "../../api/client";
import { Money, StatusBadge, Table } from "../../design-system";
import "./gorjeta.css";
import { type ColunaOpcional, SeletorColunas, useColunas } from "./colunas";
import { RegrasPessoa, temRegraPropria } from "./RegrasPessoa";
import { ReciboRescisao, SeloRecibo } from "./ReciboRescisao";
import { linkRescisao } from "../rh/rotasRh";
import { DialogoGorjetaReal } from "./GorjetaReal";
import { BarraFiltro, opcoesDe, useFiltro } from "./filtro";
import { NomePessoa, textoPessoa } from "./NomePessoa";
import { type Extratores, ThOrdenavel, aplicarOrdem, useOrdenacao } from "./ordenacao";
import { explicarPontos, textoDosAjustes } from "./explicacaoPontos";
import { idLinhaDaPessoa } from "./irParaPessoa";
import { BotoesConferencia } from "./BotoesConferencia";
import { compararComAnterior, resumirComparacao } from "./comparacaoMesAnterior";
import {
  type LocalRow, type RowPatch, fmtDate, money, mutedStyle, numInputStyle, ordenar, panelStyle, pts,
} from "./gorjetaUtils";

type Props = {
  /** Abre a aba Vales (filtrada na pessoa). */
  onVerVales: (participantId: string | null) => void;
  /** Leitura do termo de rescisão (TRCT) da contabilidade. */
  recibo: { antesDeGravar: () => Promise<void>; onAplicado: (c: TipComputation) => void; onErro: (m: string) => void };
  comp: TipComputation;
  rows: LocalRow[];
  readonly: boolean;
  onRow: RowPatch;
  onRemove: (p: TipComputedParticipant) => void;
  /** Gorjeta real no lugar da calculada (valor null volta à calculada). */
  onGorjetaReal: (participantId: string, valor: number | null, motivo: string) => Promise<void>;
  /** Relatório de conferência: o cálculo mais recente (salva a edição pendente antes) e o aviso de erro. */
  conferencia: { obterCalculo: () => Promise<TipComputation>; onErro: (mensagem: string) => void };
};

const num: CSSProperties = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
// Separa visualmente presença | pontos | valores sem precisar de uma segunda linha de cabeçalho.
const inicioBloco: CSSProperties = { borderLeft: "1px solid var(--line)" };
const grupoTd: CSSProperties = { background: "var(--paper-soft, #f2f4f7)", padding: "6px 10px", textAlign: "left" };
const totalTd: CSSProperties = { background: "var(--paper-soft, #f2f4f7)", fontWeight: 700, borderTop: "2px solid var(--line-strong, #c8d0da)" };

const somaPontos = (l: TipComputedParticipant[]) => l.reduce((a, p) => a + (p.kind === "PONTOS" ? p.points : 0), 0);
const somaGorjeta = (l: TipComputedParticipant[]) => l.reduce((a, p) => a + p.rateioAmount, 0);


const SITUACAO: Record<string, number> = { MES: 0, RESCISAO: 1, RESCISAO_QUITADA: 1, FORA_DO_PERIODO: 2 };

// O que cada coluna ordena. Vale sempre o número efetivo (o da Escala ou o digitado).
const EXTRATORES: Extratores<TipComputedParticipant> = {
  nome: (p) => p.employeeName,
  funcao: (p) => p.functionName,
  empresa: (p) => (p.semRegistro ? "Sem registro" : p.companyName),
  situacao: (p) => SITUACAO[p.tipoCalculo],
  base: (p) => (p.kind === "PONTOS" ? p.basePoints : null),
  faltas: (p) => p.faltas,
  atestados: (p) => p.atestados,
  ferias: (p) => p.ferias,
  afastamento: (p) => p.afastamento ?? 0,
  outros: (p) => p.outrosDias,
  folgas: (p) => p.folgasEscala?.total ?? null,
  dias: (p) => p.diasComputados,
  ajuste: (p) => p.pointsAdjustment,
  pontos: (p) => (p.kind === "PONTOS" ? p.points : null),
  gorjeta: (p) => p.rateioAmount,
  vales: (p) => p.creditos - p.descontos,
  liquido: (p) => p.netCommission,
};

const OPCOES_ORDEM: Array<[string, string]> = [
  ["nome", "Nome"], ["funcao", "Função"], ["empresa", "Empresa"], ["situacao", "Situação"], ["base", "Pontos-base"],
  ["faltas", "Faltas"], ["atestados", "Atestados"], ["ferias", "Férias"], ["afastamento", "Afastamento"], ["outros", "Outros dias"], ["folgas", "Folgas (escala)"], ["dias", "Dias trabalhados"],
  ["ajuste", "Ajuste"], ["pontos", "Pontos finais"], ["gorjeta", "Gorjeta"], ["vales", "Vales"], ["liquido", "Líquido"],
];
const TEXTO = new Set(["nome", "funcao", "empresa", "situacao"]);

// "Gorjeta" não se oculta: tem o lápis da gorjeta real, e é a coluna que a tabela existe para mostrar.
const COLUNAS: ColunaOpcional[] = [
  { chave: "base", rotulo: "Base" }, { chave: "faltas", rotulo: "Faltas" }, { chave: "atestados", rotulo: "Atestados" },
  { chave: "ferias", rotulo: "Férias" }, { chave: "afastamento", rotulo: "Afastamento" }, { chave: "outros", rotulo: "Outros dias" }, { chave: "folgas", rotulo: "Folgas (escala)" },
  { chave: "dias", rotulo: "Dias" },
  { chave: "ajuste", rotulo: "Ajuste" }, { chave: "pontos", rotulo: "Pontos" },
  { chave: "liquido", rotulo: "Gorjeta líquida" },
];

// ─── Rescisões do período ───────────────────────────────────────────────────
// Nome e os dois campos digitáveis (gorjeta paga, serviço até a saída) não se ocultam.
const COLUNAS_RESC: ColunaOpcional[] = [
  { chave: "saida", rotulo: "Saída" }, { chave: "contas", rotulo: "Contas a Pagar" }, { chave: "pontos", rotulo: "Pontos" },
  { chave: "situacao", rotulo: "Situação" }, { chave: "valorPonto", rotulo: "Valor do ponto" }, { chave: "calculada", rotulo: "Gorjeta calculada" },
];
const TEXTO_RESC = new Set(["nome", "situacao", "contas"]);

function situacaoRescisao(p: TipComputedParticipant): string {
  if (p.tipoCalculo === "RESCISAO_QUITADA") {
    if (p.rescisaoRecibo) return "Paga · termo lido";
    if (!p.semRegistro) return "Paga · digitada";
    return p.pagoNaRescisao ? "Paga na rescisão · fora da lista" : "Valor manual · na lista";
  }
  return p.rescisaoPendente ? "Falta o valor" : "Calculada";
}
const contasRescisao = (p: TipComputedParticipant) =>
  (p.rescisaoContasPagar ? SITUACAO_CONTA[p.rescisaoContasPagar.status].rotulo : "não lançada");

const EXT_RESC: Extratores<TipComputedParticipant> = {
  nome: (p) => p.employeeName,
  saida: (p) => p.terminationDate,
  contas: contasRescisao,
  paga: (p) => p.rescisaoValorFixo,
  pontos: (p) => p.points,
  situacao: situacaoRescisao,
  servico: (p) => p.rescisaoServicoBruto,
  valorPonto: (p) => (p.tipoCalculo === "RESCISAO_QUITADA" || p.rescisaoPendente ? null : p.valorPonto),
  calculada: (p) => (p.tipoCalculo === "RESCISAO_QUITADA" || p.rescisaoPendente ? null : p.rateioAmount),
};
// Colunas antes de "Pontos": na linha de total elas viram um espaço em branco só.
const ANTES_DOS_PONTOS = ["base", "faltas", "atestados", "ferias", "afastamento", "outros", "folgas", "dias", "ajuste"];

// Digitado diferente do que está na Escala: o número da escala aparece embaixo, para
// quem confere perceber a diferença sem abrir a Escala.
export function Ocorrencia({ value, escala, naEscala, manual, disabled, label, onChange, desconta = true, doPonto = false }: {
  value: string; escala: number; naEscala?: number; manual: boolean; disabled: boolean; label: string; onChange: (v: string) => void; desconta?: boolean;
  /** O valor automático (placeholder) vem do Ponto fechado, não só da Escala. */
  doPonto?: boolean;
}) {
  const diverge = manual && naEscala != null && Number(value) !== naEscala;
  const campo = (
    <input
      style={{ ...numInputStyle, width: 40, textAlign: "center", fontWeight: manual ? 700 : 400,
        textDecoration: desconta ? undefined : "line-through", color: desconta ? undefined : "var(--muted)" }}
      type="number" min="0" max="31" step="1" value={value} disabled={disabled} aria-label={label}
      placeholder={escala ? String(escala) : ""}
      title={(manual ? "Digitado — apague para voltar a usar a Escala" : doPonto ? "Vazio = usa o Ponto fechado (mais as faltas da Escala)" : "Vazio = usa a Escala") + (desconta ? "" : ". Não desconta para esta pessoa.")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  if (!diverge && !(doPonto && !manual)) return campo;
  if (!diverge) {
    return (
      <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
        {campo}
        <span style={{ fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap" }} title="Faltas do Ponto fechado, mais as que a Escala já marcava">do Ponto</span>
      </span>
    );
  }
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
      {campo}
      <span style={{ fontSize: 10, color: "var(--warning)", whiteSpace: "nowrap" }} title="O valor digitado é o que vale; a Escala tem outro número">
        escala: {naEscala}
      </span>
    </span>
  );
}

// Afastamento não remunerado: vem da Escala (lançado na Folha), não se digita aqui. Riscado
// quando, por decisão de quem fecha, não desconta (gorjeta integral).
function DiasAfastamento({ p }: { p: TipComputedParticipant }) {
  const dias = p.afastamento ?? 0;
  const desconta = p.regrasEfetivas.descontaAfastamento !== false;
  const titulo = dias === 0
    ? "Sem afastamento não remunerado na Escala"
    : `${dias} dia(s) de afastamento não remunerado na Escala — ${desconta ? "desconta na gorjeta" : "não desconta: gorjeta integral para esta pessoa"}. O salário desconta sempre.`;
  return (
    <span aria-label={`Afastamento de ${p.employeeName}`} title={titulo}
      style={{ fontVariantNumeric: "tabular-nums", fontWeight: dias ? 600 : 400, color: !dias || !desconta ? "var(--muted)" : undefined,
        textDecoration: dias && !desconta ? "line-through" : undefined }}>
      {dias || "—"}
    </span>
  );
}

// Folgas da Escala: só informação. A folga normal já está nos dias padrão, então não desconta.
function FolgasEscala({ f }: { f: TipComputedParticipant["folgasEscala"] }) {
  if (f == null) return <span style={mutedStyle} title="Fechado antes de a apuração guardar as folgas">—</span>;
  const partes = [`${f.folga} folga(s)`, f.feriado ? `${f.feriado} de feriado` : null, f.bancoHoras ? `${f.bancoHoras} de banco de horas` : null].filter(Boolean);
  return (
    <span style={{ ...mutedStyle, fontVariantNumeric: "tabular-nums" }} title={`${partes.join(" · ")} — só informação, não entra no cálculo`}>
      {f.total}
    </span>
  );
}

const SITUACAO_CONTA: Record<"PENDING" | "PAID" | "OVERDUE", { rotulo: string; tom: "success" | "warning" | "neutral" }> = {
  PAID: { rotulo: "paga", tom: "success" }, PENDING: { rotulo: "a vencer", tom: "neutral" }, OVERDUE: { rotulo: "vencida, sem baixa", tom: "warning" },
};

// A rescisão que a Folha lançou em Contas a Pagar para quem saiu no período.
function RescisaoLancada({ r, employeeId }: { r: TipComputedParticipant["rescisaoContasPagar"]; employeeId: string }) {
  const link = <Link className="resc-link-gorjeta" to={linkRescisao(employeeId)}>{r ? "abrir rescisão" : "lançar rescisão"}</Link>;
  if (!r) return <div><StatusBadge tone="warning">não lançada</StatusBadge><div>{link}</div></div>;
  const s = SITUACAO_CONTA[r.status];
  return (
    <div>
      {r.valor != null && <div style={{ fontWeight: 600 }}><Money value={r.valor} /></div>}
      <div style={mutedStyle}>
        vence {fmtDate(r.vencimento)}{r.parcelas > 1 ? ` · ${r.parcelas} parcelas` : ""}
      </div>
      <StatusBadge tone={s.tom}>{s.rotulo}</StatusBadge>
      <div>{link}</div>
    </div>
  );
}

export function AbaApuracao({ comp, rows, readonly, onRow, onRemove, onVerVales, recibo, onGorjetaReal, conferencia }: Props) {
  const [editandoReal, setEditandoReal] = useState<TipComputedParticipant | null>(null);
  const [regrasDe, setRegrasDe] = useState<string | null>(null);

  const rowPorFuncionario = useMemo(() => new Map(rows.map((r) => [r.employeeId, r])), [rows]);
  // Quem não participa da gorjeta (sem registro só pelo salário) não entra no rateio:
  // fica fora da tabela e das somas, numa seção à parte no fim.
  const participantes = useMemo(() => ordenar(comp.participants).filter((p) => !p.foraDaGorjeta), [comp]);
  const resumoComparacao = useMemo(() => resumirComparacao(comp, participantes), [comp, participantes]);
  const soSalario = useMemo(() => ordenar(comp.participants).filter((p) => p.foraDaGorjeta), [comp]);
  const { ordem, alternar, definir } = useOrdenacao("apuracao");
  // No celular começa com o essencial (nome, pontos, gorjeta); o resto se liga em "Colunas".
  const colunas = useColunas("apuracao", ["faltas", "atestados", "ferias", "afastamento", "outros", "folgas", "dias", "ajuste", "base"]);
  // Quem já tinha ocultado "Gorjeta" antes de ela virar fixa volta a vê-la.
  const v = (c: string) => c === "gorjeta" || colunas.visivel(c);
  const visiveis = COLUNAS.filter((c) => v(c.chave)).length + 1;
  const brancoTotal = ANTES_DOS_PONTOS.filter(v).length;
  const [agrupar, setAgruparState] = useState(() => {
    try { return window.localStorage.getItem("gorjeta-agrupar") !== "nao"; } catch { return true; }
  });
  function setAgrupar(v: boolean) {
    setAgruparState(v);
    try { window.localStorage.setItem("gorjeta-agrupar", v ? "sim" : "nao"); } catch { /* só não lembra */ }
  }
  // Filtro: nome/apelido/função/empresa pelo texto; vínculo, empresa, função e situação por lista.
  const filtro = useFiltro("apuracao");
  const filtroResc = useFiltro("apuracao-rescisoes");
  const ordResc = useOrdenacao("apuracao-rescisoes");
  const colResc = useColunas("apuracao-rescisoes", ["saida", "valorPonto", "calculada"]);
  const ROTULO_SITUACAO: Record<string, string> = { MES: "No mês", RESCISAO: "Desligado no período", RESCISAO_QUITADA: "Desligado no período", FORA_DO_PERIODO: "Fora do período" };
  const listasFiltro = [
    { chave: "vinculo", rotulo: "Vínculo", opcoes: [{ valor: "CLT", rotulo: "CLT" }, { valor: "Sem registro", rotulo: "Sem registro" }] },
    { chave: "empresa", rotulo: "Empresa", opcoes: opcoesDe(participantes, (p) => p.companyName) },
    { chave: "funcao", rotulo: "Função", opcoes: opcoesDe(participantes, (p) => p.functionName) },
    { chave: "situacao", rotulo: "Situação", opcoes: ["No mês", "Desligado no período", "Fora do período"].map((x) => ({ valor: x, rotulo: x })) },
  ];
  const filtrados = filtro.aplicar(participantes,
    (p) => [textoPessoa(p.employeeName, p.apelido), p.functionName ?? "", p.companyName ?? ""].join(" "),
    { vinculo: (p) => (p.semRegistro ? "Sem registro" : "CLT"), empresa: (p) => p.companyName, funcao: (p) => p.functionName, situacao: (p) => ROTULO_SITUACAO[p.tipoCalculo] });
  const ordenados = aplicarOrdem(filtrados, ordem, EXTRATORES);
  // Texto começa do A; número começa do maior, que é o que se costuma conferir.
  const ordenarPor = (coluna: string) => alternar(coluna, TEXTO.has(coluna) ? "asc" : "desc");
  const th = (coluna: string) => ({ coluna, ordem, onOrdenar: () => ordenarPor(coluna) });
  const rescisoes = participantes.filter((p) => p.tipoCalculo === "RESCISAO" || p.tipoCalculo === "RESCISAO_QUITADA");
  // Rescisões: ordem, filtro e colunas próprios (a tabela de cima não mexe nesta).
  const listasResc = [
    { chave: "vinculo", rotulo: "Vínculo", opcoes: [{ valor: "CLT", rotulo: "CLT" }, { valor: "Sem registro", rotulo: "Sem registro" }] },
    { chave: "situacao", rotulo: "Situação", opcoes: opcoesDe(rescisoes, situacaoRescisao) },
    { chave: "contas", rotulo: "Contas a Pagar", opcoes: opcoesDe(rescisoes, contasRescisao) },
  ];
  const rescFiltradas = filtroResc.aplicar(rescisoes,
    (p) => [textoPessoa(p.employeeName, p.apelido), p.functionName ?? "", p.companyName ?? ""].join(" "),
    { vinculo: (p) => (p.semRegistro ? "Sem registro" : "CLT"), situacao: situacaoRescisao, contas: contasRescisao });
  const rescLinhas = aplicarOrdem(rescFiltradas, ordResc.ordem, EXT_RESC);
  const vr = colResc.visivel;
  const thR = (c: string) => ({ coluna: c, ordem: ordResc.ordem, onOrdenar: () => ordResc.alternar(c, TEXTO_RESC.has(c) ? "asc" : "desc") });
  // Agrupado: a ordem vale dentro de cada grupo. Sem agrupar: uma lista só, como no Excel.
  const grupos = agrupar ? [
    { chave: "mes", titulo: "No mês", nota: null as string | null, lista: ordenados.filter((p) => p.tipoCalculo === "MES") },
    { chave: "resc", titulo: "Desligados no período", nota: "Valor do ponto próprio (serviço até a saída, menos a retenção e a quebra, ÷ 100). "
      + (comp.sobraRescisaoParaSaldo
        ? "O ponto do mês não desconta as rescisões: o que quem saiu deixou de ganhar depois da saída vai para o livre."
        : "O valor e os pontos das rescisões saem antes de dividir o restante entre quem fica."),
      lista: ordenados.filter((p) => p.tipoCalculo === "RESCISAO" || p.tipoCalculo === "RESCISAO_QUITADA") },
    { chave: "fora", titulo: "Fora do período", nota: "Saíram antes do início do período: não recebem nesta competência.",
      lista: ordenados.filter((p) => p.tipoCalculo === "FORA_DO_PERIODO") },
  ] : [{ chave: "todos", titulo: "Todos", nota: null as string | null, lista: ordenados }];
  const totalVales = filtrados.reduce((a, p) => a + p.creditos - p.descontos, 0);

  const diasDoCiclo = (() => {
    const dias = Math.round((Date.parse(comp.periodEnd) - Date.parse(comp.periodStart)) / 86_400_000) + 1;
    return Number.isFinite(dias) && dias > 0 ? dias : null;
  })();

  function linha(p: TipComputedParticipant) {
    const r = rowPorFuncionario.get(p.employeeId);
    if (!r) return null;
    const fora = p.tipoCalculo === "FORA_DO_PERIODO";
    const set = (patch: Partial<LocalRow>) => onRow(p.employeeId, patch);
    const explicacao = explicarPontos(p, diasDoCiclo);
    const comparacao = compararComAnterior(p, comp.pointValue, comp.anterior);
    const saldoVales = p.creditos - p.descontos;
    return (
      <Table.Row key={p.employeeId} id={idLinhaDaPessoa(p.employeeId)} style={fora ? { opacity: 0.55 } : undefined}>
        <Table.Td>
          <NomePessoa nome={p.employeeName} apelido={p.apelido}>
            {p.functionName && <span style={mutedStyle}>{p.functionName}</span>}
            {p.semRegistro && <StatusBadge tone="warning">Sem registro</StatusBadge>}
            {p.terminationDate && p.tipoCalculo !== "MES" && <StatusBadge tone="neutral">Saída {fmtDate(p.terminationDate)}</StatusBadge>}
          </NomePessoa>
        </Table.Td>
{v("base") && (
        <Table.Td align="center" style={num}>
          {p.kind === "FIXO"
            ? <input style={{ ...numInputStyle, width: 90 }} type="number" step="0.01" inputMode="decimal" value={r.fixedAmount} disabled={readonly}
                aria-label={`Cota fixa de ${p.employeeName}`} title="Cota fixa em R$" onChange={(e) => set({ fixedAmount: e.target.value })} />
            : pts(p.basePoints)}
        </Table.Td>
)}
{v("faltas") && (
        <Table.Td align="center" style={inicioBloco}><Ocorrencia label={`Faltas de ${p.employeeName}`} desconta={p.regrasEfetivas.descontaFalta} value={r.faltas} escala={p.faltasOrigem !== "MANUAL" ? p.faltas : 0} doPonto={p.faltasOrigem === "PONTO"} naEscala={p.escala?.faltas} manual={r.faltas !== ""} disabled={readonly} onChange={(v) => set({ faltas: v })} /></Table.Td>
)}
{v("atestados") && (
        <Table.Td align="center"><Ocorrencia label={`Atestados de ${p.employeeName}`} desconta={p.regrasEfetivas.descontaAtestado} value={r.atestados} escala={p.atestadosOrigem === "ESCALA" ? p.atestados : 0} naEscala={p.escala?.atestados} manual={r.atestados !== ""} disabled={readonly} onChange={(v) => set({ atestados: v })} /></Table.Td>
)}
{v("ferias") && (
        <Table.Td align="center"><Ocorrencia label={`Férias de ${p.employeeName}`} desconta={p.regrasEfetivas.descontaFerias} value={r.ferias} escala={p.feriasOrigem === "ESCALA" ? p.ferias : 0} naEscala={p.escala?.ferias} manual={r.ferias !== ""} disabled={readonly} onChange={(v) => set({ ferias: v })} /></Table.Td>
)}
{v("afastamento") && (
        <Table.Td align="center"><DiasAfastamento p={p} /></Table.Td>
)}
{v("outros") && (
        <Table.Td align="center"><Ocorrencia label={`Outros dias de ${p.employeeName}`} desconta={p.regrasEfetivas.descontaOutros} value={r.outrosDias} escala={0} manual={r.outrosDias !== ""} disabled={readonly} onChange={(v) => set({ outrosDias: v })} /></Table.Td>
)}
{v("folgas") && (
        <Table.Td align="center"><FolgasEscala f={p.folgasEscala ?? null} /></Table.Td>
)}
{v("dias") && (
        <Table.Td align="center" title={`Presença ${(p.fatorPresenca * 100).toFixed(0)}% · ${p.diasElegiveis} dias corridos no vínculo${p.diasReferencia !== p.diasPrevistos ? ` · proporcional: ${p.diasComputados} de ${p.diasReferencia} dias do período` : ""}`}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3, ...num }}>
            <strong style={{ color: p.diasComputados < p.diasPrevistos ? "var(--warning)" : undefined }}>{p.diasComputados}</strong>
            <span style={{ color: "var(--muted)" }}>/</span>
            <input style={{ ...numInputStyle, width: 38, textAlign: "center", fontWeight: r.diasPrevistosOverride ? 700 : 400 }}
              type="number" min="0" step="1" value={r.diasPrevistosOverride} disabled={readonly}
              aria-label={`Dias previstos de ${p.employeeName}`} placeholder={String(p.diasPrevistos)}
              title="Dias previstos. Preencha só para corrigir o cálculo."
              onChange={(e) => set({ diasPrevistosOverride: e.target.value })} />
          </span>
        </Table.Td>
)}
{v("ajuste") && (
        <Table.Td align="center" style={inicioBloco}>
          {p.kind === "PONTOS"
            ? <input style={{ ...numInputStyle, width: 52, textAlign: "center", fontWeight: p.pointsAdjustment ? 700 : 400, color: p.pointsAdjustment < 0 ? "var(--danger)" : p.pointsAdjustment > 0 ? "var(--success)" : undefined }}
                type="number" step="0.5" value={r.pointsAdjustment} disabled={readonly || fora}
                aria-label={`Ajuste de pontos de ${p.employeeName}`} placeholder="0" title="Acréscimo (+) ou desconto (−) do mês, sem mudar a base"
                onChange={(e) => set({ pointsAdjustment: e.target.value })} />
            : "—"}
          {p.kind === "PONTOS" && p.pontosOcorrencias > 0 && (
            <div style={{ ...mutedStyle, fontSize: 11, color: "var(--danger)" }} title="Descontado pelas ocorrências do ciclo (Pessoas → Ocorrências)">
              −{pts(p.pontosOcorrencias)} ocorr.
            </div>
          )}
        </Table.Td>
)}
{v("pontos") && (
        <Table.Td align="center" style={{ ...num, fontWeight: 700 }}
          title={p.kind === "PONTOS" ? (explicacao?.longa ?? `${pts(p.basePoints)} pts, mês cheio${textoDosAjustes(p)}`) : undefined}>
          {p.kind === "PONTOS" ? pts(p.points) : "—"}
          {p.kind === "PONTOS" && p.pontosApurados !== p.basePoints && (
            <div style={{ ...mutedStyle, fontSize: 11, fontWeight: 400 }}>de {pts(p.basePoints)}{explicacao ? ` · ${explicacao.curta}` : ""}</div>
          )}
        </Table.Td>
)}
{v("gorjeta") && (
        <Table.Td align="center" style={{ ...num, ...inicioBloco }}>
          {p.rescisaoPendente
            ? <StatusBadge tone="warning">pendente</StatusBadge>
            : <>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Money value={p.rateioAmount} />
                  {p.gorjetaReal && <StatusBadge tone="info" title={p.gorjetaReal.motivo ?? undefined}>real</StatusBadge>}
                  {!readonly && p.participantId && p.kind === "PONTOS" && p.tipoCalculo === "MES" && (
                    <button type="button" className="botao-desfazer" aria-label={"Gorjeta real de " + p.employeeName} title="Digitar a gorjeta real"
                      onClick={() => setEditandoReal(p)}><Pencil size={12} /></button>
                  )}
                </span>
                {p.gorjetaReal && <div style={{ ...mutedStyle, fontSize: 11 }}>calculada <Money value={p.gorjetaCalculada} /></div>}
                {comparacao && (
                  <details className={`comparacao comparacao-${comparacao.tipo}`}>
                    <summary aria-label={`${comparacao.rotulo}. Ver o que mudou`}>{comparacao.curta}</summary>
                    <span className="comparacao-texto">{comparacao.longa}</span>
                  </details>
                )}
                {p.tipoCalculo === "RESCISAO" && <div style={{ ...mutedStyle, fontSize: 11 }}>ponto {money(p.valorPonto)}</div>}
                {p.tipoCalculo === "RESCISAO_QUITADA" && <div style={{ ...mutedStyle, fontSize: 11 }}>quitada</div>}
              </>}
        </Table.Td>
)}
{v("liquido") && (
        <Table.Td align="center" style={{ ...num, fontWeight: 700 }}>
          <Money value={p.netCommission} />
          {saldoVales !== 0 && (
            <div style={{ fontSize: 11, fontWeight: 400, color: saldoVales < 0 ? "var(--danger)" : "var(--success)" }}>vales {money(saldoVales)}</div>
          )}
        </Table.Td>
)}
        <Table.Td style={{ whiteSpace: "nowrap", position: "relative" }}>
          <button type="button" onClick={() => setRegrasDe(regrasDe === p.employeeId ? null : p.employeeId)}
            aria-expanded={regrasDe === p.employeeId} aria-label={`Regras de presença de ${p.employeeName}`}
            title={temRegraPropria(p.regras) ? "Regras próprias desta pessoa" : "Regras de presença (seguindo o período)"}
            style={{ border: "none", borderRadius: 6, padding: 4, cursor: "pointer", position: "relative",
              background: regrasDe === p.employeeId ? "var(--paper-soft)" : "transparent",
              color: temRegraPropria(p.regras) ? "var(--gold)" : "var(--muted)" }}>
            <Settings2 size={15} />
          </button>
          {regrasDe === p.employeeId && (
            <RegrasPessoa comp={comp} p={p} regras={r.regras} disabled={readonly}
              onChange={(regras) => set({ regras })} onFechar={() => setRegrasDe(null)} />
          )}
          <button type="button" onClick={() => onVerVales(p.participantId)} disabled={!p.participantId}
            aria-label={`Vales de ${p.employeeName}`} title="Ver e lançar vales na aba Vales"
            style={{ border: "none", borderRadius: 6, background: "transparent", cursor: "pointer", color: p.vales.length ? "var(--ink)" : "var(--muted)", padding: 4, position: "relative" }}>
            <ReceiptText size={15} />
            {p.vales.length > 0 && (
              <span style={{ position: "absolute", top: -2, right: -2, fontSize: 10, lineHeight: "14px", minWidth: 14, borderRadius: 7, background: "var(--gold)", color: "#fff", textAlign: "center" }}>{p.vales.length}</span>
            )}
          </button>
          {!readonly && (
            <button type="button" onClick={() => onRemove(p)} aria-label={`Remover ${p.employeeName}`} title="Tirar deste período"
              style={{ border: "none", background: "transparent", cursor: "pointer", color: "var(--muted)" }}>
              <Trash2 size={15} />
            </button>
          )}
        </Table.Td>
      </Table.Row>
    );
  }

  // Cabeçalho das colunas: vem logo abaixo da faixa de cada grupo (grupo em cima, colunas embaixo).
  const cabecalho = (chave: string) => (
    <Table.Row key={`colunas-${chave}`} className="linha-colunas">
            <ThOrdenavel {...th("nome")} align="left" minWidth={190}>Funcionário</ThOrdenavel>
{v("base") && (
            <ThOrdenavel {...th("base")} align="center" title="Pontos da função + ponto extra do cadastro">Base</ThOrdenavel>
)}
{v("faltas") && (
            <ThOrdenavel {...th("faltas")} align="center" style={inicioBloco} title="Faltas injustificadas no período">Faltas</ThOrdenavel>
)}
{v("atestados") && (
            <ThOrdenavel {...th("atestados")} align="center" title="Atestados">Atest.</ThOrdenavel>
)}
{v("ferias") && (
            <ThOrdenavel {...th("ferias")} align="center" title="Dias corridos de férias no ciclo. Descontam na proporção dos dias padrão (15 de 31 corridos ≈ metade), como o afastamento.">Férias</ThOrdenavel>
)}
{v("afastamento") && (
            <ThOrdenavel {...th("afastamento")} align="center" title="Afastamento não remunerado (dias da Escala no ciclo). Desconta na gorjeta pela regra do período ou da pessoa; o salário desconta sempre">Afast.</ThOrdenavel>
)}
{v("outros") && (
            <ThOrdenavel {...th("outros")} align="center">Outros</ThOrdenavel>
)}
{v("folgas") && (
            <ThOrdenavel {...th("folgas")} align="center" title="Folgas marcadas na Escala no período (F, FF e FBH) — só informação, não entra no cálculo">Folgas</ThOrdenavel>
)}
{v("dias") && (
            <ThOrdenavel {...th("dias")} align="center" title={`Dias trabalhados / previstos (${comp.diasPadrao} no mês cheio)`}>Dias</ThOrdenavel>
)}
{v("ajuste") && (
            <ThOrdenavel {...th("ajuste")} align="center" style={inicioBloco} title="Acréscimo ou desconto de pontos no mês">Ajuste</ThOrdenavel>
)}
{v("pontos") && (
            <ThOrdenavel {...th("pontos")} align="center" title="Pontos finais: base × dias ÷ previstos + ajuste">Pontos</ThOrdenavel>
)}
{v("gorjeta") && (
            <ThOrdenavel {...th("gorjeta")} align="center" style={inicioBloco}>Gorjeta</ThOrdenavel>
)}
{v("liquido") && (
            <ThOrdenavel {...th("liquido")} align="center" title="Gorjeta − vales + créditos">Gorjeta líquida</ThOrdenavel>
)}
            <Table.Th aria-label="Ações"> </Table.Th>
    </Table.Row>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {editandoReal && editandoReal.participantId && (
        <DialogoGorjetaReal participante={editandoReal} onFechar={() => setEditandoReal(null)}
          onSalvar={(valor, motivo) => onGorjetaReal(editandoReal.participantId!, valor, motivo)} />
      )}
      {resumoComparacao && <p className="comparacao-resumo">{resumoComparacao}</p>}
      <div className="barra-lista">
        <label className="barra-lista-campo">
          <span>Ordenar por</span>
          <select value={ordem?.coluna ?? ""}
            onChange={(e) => definir(e.target.value ? { coluna: e.target.value, direcao: TEXTO.has(e.target.value) ? "asc" : "desc" } : null)}>
            <option value="">Nome (padrão)</option>
            {OPCOES_ORDEM.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {ordem && (
          <>
            <button type="button" className="barra-lista-botao" onClick={() => definir({ coluna: ordem.coluna, direcao: ordem.direcao === "asc" ? "desc" : "asc" })}
              title="Inverter a ordem" aria-label={ordem.direcao === "asc" ? "Crescente — inverter" : "Decrescente — inverter"}>
              {ordem.direcao === "asc" ? "↑ A→Z / menor" : "↓ Z→A / maior"}
            </button>
            <button type="button" className="barra-lista-link" onClick={() => definir(null)}>limpar</button>
          </>
        )}
        <SeletorColunas colunas={COLUNAS} ocultas={colunas.ocultas} alternar={colunas.alternar} mostrarTodas={colunas.mostrarTodas} />
        <BotoesConferencia obterCalculo={conferencia.obterCalculo} onErro={conferencia.onErro} />
        <div className="barra-lista-segmento" role="group" aria-label="Visualização">
          <button type="button" aria-pressed={agrupar} onClick={() => setAgrupar(true)}>Por situação</button>
          <button type="button" aria-pressed={!agrupar} onClick={() => setAgrupar(false)}>Lista única</button>
        </div>
      </div>

      <BarraFiltro filtro={filtro} listas={listasFiltro} total={participantes.length} visiveis={filtrados.length} />
      {filtrados.length === 0 && <span style={mutedStyle}>Ninguém bate com o filtro.</span>}
      <Table className="tabela-gorjeta">
        <Table.Body>
          {grupos.map((g) => g.lista.length > 0 && (
            <Fragment key={g.chave}>
              <Table.Row>
                <Table.Td colSpan={visiveis + 2} style={grupoTd}>
                  <div className="grupo-cabecalho">
                    <strong>{g.titulo}</strong>
                    <span className="grupo-chip">{g.lista.length} {g.lista.length === 1 ? "pessoa" : "pessoas"}</span>
                    <span className="grupo-chip">{pts(somaPontos(g.lista))} pts</span>
                    <span className="grupo-chip grupo-chip-valor">{money(somaGorjeta(g.lista))}</span>
                  </div>
                  {g.nota && <div className="grupo-nota">{g.nota}</div>}
                </Table.Td>
              </Table.Row>
              {cabecalho(g.chave)}
              {g.lista.map(linha)}
            </Fragment>
          ))}
          <Table.Row>
            <Table.Td style={totalTd}>{filtro.ativo ? `Total do filtro (${filtrados.length} de ${participantes.length})` : "Total distribuído"}</Table.Td>
            {brancoTotal > 0 && <Table.Td colSpan={brancoTotal} style={totalTd}> </Table.Td>}
{v("pontos") && (
            <Table.Td align="center" style={{ ...totalTd, ...num }}>{pts(somaPontos(filtrados))}</Table.Td>
)}
{v("gorjeta") && (
            <Table.Td align="center" style={{ ...totalTd, ...num }}>{money(somaGorjeta(filtrados))}</Table.Td>
)}
{v("liquido") && (
            <Table.Td align="center" style={{ ...totalTd, ...num }}>
              {money(filtrados.reduce((a, p) => a + p.netCommission, 0))}
              {totalVales !== 0 && <div style={{ ...mutedStyle, fontSize: 11, fontWeight: 400 }}>vales {money(totalVales)}</div>}
            </Table.Td>
)}
            <Table.Td style={totalTd}> </Table.Td>
          </Table.Row>
        </Table.Body>
      </Table>
      <span style={mutedStyle}>
        Ocorrências em cinza vêm da Escala; digite só para corrigir (em negrito = digitado; "escala: N" embaixo = a Escala tem outro número).
        Folgas da Escala só aparecem: a folga normal já está nos dias padrão. Pontos finais = base × trabalhados ÷ previstos + ajuste − ocorrências (Pessoas → Ocorrências).
        O total distribuído é o mesmo do resumo acima.
      </span>

      {soSalario.length > 0 && (
        <details className="como-funciona" data-testid="fora-da-gorjeta">
          <summary>Fora da gorjeta — só salário ({soSalario.length})</summary>
          <span style={mutedStyle}>
            Sem registro que não participa da gorjeta: não tem pontos nem entra no rateio (o valor do ponto e o livre não mudam).
            Recebe o salário do mês, com hora extra e vales, na Lista de pagamento.
          </span>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {soSalario.map((p) => (
              <li key={p.employeeId} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <NomePessoa nome={p.employeeName} apelido={p.apelido}>
                  {p.functionName && <span style={mutedStyle}>{p.functionName}</span>}
                  {p.admissionDate && <span style={mutedStyle}>admissão {fmtDate(p.admissionDate)}</span>}
                  {p.terminationDate && <span style={mutedStyle}>saída {fmtDate(p.terminationDate)}</span>}
                </NomePessoa>
                <button type="button" className="barra-lista-link" onClick={() => onVerVales(p.participantId)} disabled={!p.participantId}
                  aria-label={`Vales de ${p.employeeName}`}>
                  {p.vales.length ? `${p.vales.length} vale(s)` : "vales"}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {rescisoes.length > 0 && (
        <div style={panelStyle} id="rescisoes-do-periodo" tabIndex={-1}>
          <strong>Rescisões do período</strong>
          <span style={mutedStyle}>Informe a <strong>gorjeta paga</strong> de cada saída (digitada, lida do termo ou vinda da rescisão lançada) ou, sem ela, o serviço até a saída.</span>
          <details className="como-funciona">
            <summary>Como funciona</summary>
            <span style={mutedStyle}>
              A gorjeta paga vira pontos pelo valor do ponto na saída. Pagou menos que o direito: a diferença volta ao livre para distribuir;
              pagou mais: vira extra automático e sai do saldo. CLT recebe na rescisão (TRCT). Sem registro com a rescisão lançada em
              Contas a Pagar já recebeu e sai da lista do mês; sem ela, recebe na lista, com o salário.
            </span>
          </details>
          <ReciboRescisao year={comp.year} month={comp.month} readonly={readonly}
            antesDeGravar={recibo.antesDeGravar} onAplicado={recibo.onAplicado} onErro={recibo.onErro} />
          <div className="barra-lista">
            <div style={{ marginLeft: "auto" }}>
              <SeletorColunas colunas={COLUNAS_RESC} ocultas={colResc.ocultas} alternar={colResc.alternar} mostrarTodas={colResc.mostrarTodas} />
            </div>
          </div>
          <BarraFiltro filtro={filtroResc} listas={listasResc} total={rescisoes.length} visiveis={rescFiltradas.length} />
          {rescFiltradas.length === 0 && <span style={mutedStyle}>Nenhuma rescisão bate com o filtro.</span>}
          <Table className="tabela-gorjeta">
            <Table.Head>
              <Table.Row>
                <ThOrdenavel {...thR("nome")} align="left" minWidth={180}>Funcionário</ThOrdenavel>
                {vr("saida") && <ThOrdenavel {...thR("saida")}>Saída</ThOrdenavel>}
                {vr("contas") && <ThOrdenavel {...thR("contas")} title="Rescisão lançada pela Folha em Contas a Pagar">Contas a Pagar</ThOrdenavel>}
                <ThOrdenavel {...thR("paga")} title="Gorjeta já paga na rescisão: digite ou leia o termo">Gorjeta paga</ThOrdenavel>
                {vr("pontos") && <ThOrdenavel {...thR("pontos")}>Pontos</ThOrdenavel>}
                {vr("situacao") && <ThOrdenavel {...thR("situacao")}>Situação</ThOrdenavel>}
                <ThOrdenavel {...thR("servico")} title="Alternativa: sem a gorjeta paga, calcula pelo serviço arrecadado até a saída">Ou: serviço até a saída</ThOrdenavel>
                {vr("valorPonto") && <ThOrdenavel {...thR("valorPonto")}>Valor do ponto</ThOrdenavel>}
                {vr("calculada") && <ThOrdenavel {...thR("calculada")}>Gorjeta calculada</ThOrdenavel>}
              </Table.Row>
            </Table.Head>
            <Table.Body>
              {rescLinhas.map((p) => {
                const r = rowPorFuncionario.get(p.employeeId);
                if (!r) return null;
                const quitada = p.tipoCalculo === "RESCISAO_QUITADA";
                return (
                  <Table.Row key={p.employeeId}>
                    <Table.Td style={{ textAlign: "left" }}>
                      <NomePessoa nome={p.employeeName} apelido={p.apelido}>
                        {p.semRegistro && <StatusBadge tone="warning">Sem registro</StatusBadge>}
                        {!vr("saida") && p.terminationDate && <StatusBadge tone="neutral">Saída {fmtDate(p.terminationDate)}</StatusBadge>}
                      </NomePessoa>
                      {/* Com "Contas a Pagar" oculta, o atalho para a rescisão continua aqui. */}
                      {!vr("contas") && (
                        <Link className="resc-link-gorjeta" to={linkRescisao(p.employeeId)}>
                          {p.rescisaoContasPagar ? "abrir rescisão" : "lançar rescisão"}
                        </Link>
                      )}
                    </Table.Td>
                    {vr("saida") && <Table.Td>{fmtDate(p.terminationDate)}</Table.Td>}
                    {vr("contas") && <Table.Td><RescisaoLancada r={p.rescisaoContasPagar} employeeId={p.employeeId} /></Table.Td>}
                    <Table.Td>
                      <input style={{ ...numInputStyle, width: 100, fontWeight: 600 }} type="number" step="0.01" inputMode="decimal" min="0" value={r.rescisaoValorFixo}
                        disabled={readonly || Boolean(p.rescisaoContasPagar?.gorjetaDefinida)} aria-label={`Gorjeta paga na rescisão de ${p.employeeName}`} placeholder="R$ pago"
                        onChange={(e) => onRow(p.employeeId, { rescisaoValorFixo: e.target.value })} />
                      {p.rescisaoContasPagar?.gorjetaDefinida && (
                        <div style={mutedStyle}>
                          definida na rescisão · <Link className="resc-link-gorjeta" to={linkRescisao(p.employeeId)}>ajustar</Link>
                        </div>
                      )}
                    </Table.Td>
                    {vr("pontos") && (
                    <Table.Td>
                      <div style={{ fontWeight: 600 }}>{pts(p.points)}</div>
                      {quitada && p.pontosDireito !== p.points && <div style={mutedStyle}>direito {pts(p.pontosDireito)}</div>}
                      {quitada && p.pontosDevolvidos > 0 && <div className="nota-pontos nota-volta" title="Ficam livres para o responsável distribuir no mês; o que sobrar segue o destino da sobra do período">{pts(p.pontosDevolvidos)} pts livres para distribuir</div>}
                      {quitada && p.extraRescisao > 0 && (
                        <div className="nota-pontos nota-extra" title={p.justificativaExtra ?? undefined}>+{pts(p.extraRescisao)} extra automático</div>
                      )}
                    </Table.Td>
                    )}
                    {vr("situacao") && (
                    <Table.Td>
                      {p.semRegistro && p.pagoNaRescisao && <div style={{ marginBottom: 4 }}><StatusBadge tone="success" title="A rescisão lançada em Contas a Pagar já pagou salário e gorjeta até a saída">Paga na rescisão · fora da lista</StatusBadge></div>}
                      {quitada ? (p.rescisaoRecibo
                        ? <SeloRecibo pago pagamento={p.rescisaoRecibo.pagamento} arquivo={p.rescisaoRecibo.arquivo} />
                        : p.semRegistro ? (p.pagoNaRescisao ? null
                          : <StatusBadge tone="info" title="Sem registro e sem rescisão lançada: o valor vai para a lista de pagamento com o salário">Valor manual · na lista</StatusBadge>)
                          : <StatusBadge tone="success">Paga · digitada</StatusBadge>)
                        : p.rescisaoPendente ? <StatusBadge tone="warning">Falta o valor</StatusBadge>
                        : <StatusBadge tone="info">Calculada</StatusBadge>}
                    </Table.Td>
                    )}
                    <Table.Td>
                      <input style={{ ...numInputStyle, width: 110 }} type="number" step="0.01" inputMode="decimal" min="0" value={r.rescisaoServicoBruto}
                        disabled={readonly || quitada} aria-label={`Serviço bruto até a saída de ${p.employeeName}`}
                        placeholder={p.rescisaoServicoOrigem === "FATURAMENTO" && p.rescisaoServicoBruto != null ? p.rescisaoServicoBruto.toFixed(2) : ""}
                        title="Vazio = soma do faturamento do início do período até a saída"
                        onChange={(e) => onRow(p.employeeId, { rescisaoServicoBruto: e.target.value })} />
                    </Table.Td>
                    {vr("valorPonto") && <Table.Td>{quitada || p.rescisaoPendente ? "—" : money(p.valorPonto)}</Table.Td>}
                    {vr("calculada") && <Table.Td>{quitada || p.rescisaoPendente ? "—" : money(p.rateioAmount)}</Table.Td>}
                  </Table.Row>
                );
              })}
              {rescFiltradas.length > 0 && (
              <Table.Row>
                <Table.Td style={totalTd}>{filtroResc.ativo ? `Total do filtro (${rescFiltradas.length} de ${rescisoes.length})` : "Total das rescisões"}</Table.Td>
                {vr("saida") && <Table.Td style={totalTd}> </Table.Td>}
                {vr("contas") && <Table.Td style={totalTd}> </Table.Td>}
                <Table.Td align="center" style={{ ...totalTd, ...num }}>{money(rescFiltradas.reduce((a, p) => a + p.rateioAmount, 0))}</Table.Td>
                {vr("pontos") && <Table.Td align="center" style={{ ...totalTd, ...num }}>{pts(rescFiltradas.reduce((a, p) => a + p.points, 0))}</Table.Td>}
                {vr("situacao") && <Table.Td style={totalTd}>{rescFiltradas.some((p) => p.rescisaoPendente) ? <StatusBadge tone="warning">com pendência</StatusBadge> : " "}</Table.Td>}
                <Table.Td style={totalTd}> </Table.Td>
                {vr("valorPonto") && <Table.Td style={totalTd}> </Table.Td>}
                {vr("calculada") && <Table.Td style={totalTd}> </Table.Td>}
              </Table.Row>
              )}
            </Table.Body>
          </Table>
        </div>
      )}
    </div>
  );
}
