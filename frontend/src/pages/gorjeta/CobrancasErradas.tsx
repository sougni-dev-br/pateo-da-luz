// Cobranças erradas (cobrou a menos, esqueceu item): o prejuízo volta para a casa,
// descontado da gorjeta em parcelas até o teto do período. A apuração calcula a parcela;
// o fechamento grava. Aqui se lança, corrige e cancela, e se vê o saldo de cada uma.
import { Ban, Pencil, Plus } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import {
  type TipCobranca, type TipCobrancaPayload, cancelarTipCobranca, criarTipCobranca, editarTipCobranca, getTipCobrancas,
} from "../../api/client";
import { Button, StatusBadge, Table } from "../../design-system";
import { SeletorFuncionario, type PessoaSelecionavel } from "./SeletorFuncionario";
import { inputStyle, money, mutedStyle, panelStyle } from "./gorjetaUtils";

type Props = {
  /** Quem pode receber a cobrança: a equipe do período (id = employeeId). */
  pessoas: PessoaSelecionavel[];
  /** Lançar pede a permissão de criar; corrigir, a de editar; cancelar, a de excluir (como no backend). */
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  tetoPct: number | null;
  onNotice: (tone: "success" | "error" | "warning", message: string) => void;
  /** Uma cobrança mudou: a apuração recalcula as parcelas. */
  onChanged: () => void;
};

type Formulario = { id: string | null; employeeId: string; ocorrenciaEm: string; referencia: string; descricao: string; valor: string };
// Hoje no fuso de quem usa (toISOString daria o dia seguinte depois das 21h em São Paulo).
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const vazio = (): Formulario => ({ id: null, employeeId: "", ocorrenciaEm: hoje(), referencia: "", descricao: "", valor: "" });
const dia = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const campo = { display: "flex", flexDirection: "column", gap: 4 } as const;
const TOM = { ABERTA: "warning", QUITADA: "success", CANCELADA: "neutral" } as const;
const ROTULO = { ABERTA: "Em aberto", QUITADA: "Quitada", CANCELADA: "Cancelada" } as const;

export function CobrancasErradas({ pessoas, canCreate, canEdit, canDelete, tetoPct, onNotice, onChanged }: Props) {
  const [lista, setLista] = useState<TipCobranca[] | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [cancelando, setCancelando] = useState<{ id: string; motivo: string } | null>(null);
  const [verTodas, setVerTodas] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const erro = (e: unknown) => onNotice("error", (e as Error).message);

  async function carregar() {
    try { setLista((await getTipCobrancas()).cobrancas); setFalhou(false); } catch (e) { setFalhou(true); erro(e); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void carregar(); }, []);

  const visiveis = useMemo(() => (lista ?? []).filter((c) => verTodas || c.status === "ABERTA"), [lista, verTodas]);
  const saldoAberto = (lista ?? []).filter((c) => c.status === "ABERTA").reduce((a, c) => a + c.saldo, 0);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const valorTotal = Number(form.valor.replace(",", "."));
    if (!form.id && !form.employeeId) return onNotice("error", "Escolha o funcionário.");
    if (!(valorTotal > 0)) return onNotice("error", "Informe o valor da cobrança.");
    const payload: TipCobrancaPayload = {
      ...(form.id ? {} : { employeeId: form.employeeId }),
      ocorrenciaEm: form.ocorrenciaEm, referencia: form.referencia.trim() || null, descricao: form.descricao.trim(), valorTotal,
    };
    setOcupado(true);
    try {
      if (form.id) await editarTipCobranca(form.id, payload);
      else await criarTipCobranca(payload);
      onNotice("success", form.id ? "Cobrança corrigida." : "Cobrança lançada: a parcela entra no período aberto mais antigo que cobre a data da ocorrência.");
      setForm(null);
      await carregar();
      onChanged();
    } catch (e2) { erro(e2); } finally { setOcupado(false); }
  }

  async function cancelar() {
    if (!cancelando) return;
    setOcupado(true);
    try {
      const r = await cancelarTipCobranca(cancelando.id, cancelando.motivo);
      onNotice("success", r.jaDescontado > 0
        ? `Cobrança cancelada. ${money(r.jaDescontado)} já descontados em períodos fechados continuam; para devolver, lance um crédito.`
        : "Cobrança cancelada.");
      setCancelando(null);
      await carregar();
      onChanged();
    } catch (e) { erro(e); } finally { setOcupado(false); }
  }

  return (
    <section style={panelStyle} aria-labelledby="titulo-cobrancas">
      <div className="barra-lista" style={{ justifyContent: "space-between" }}>
        <div>
          <strong id="titulo-cobrancas">Cobranças erradas</strong>
          <div style={mutedStyle}>
            Cobrou a menos ou esqueceu item: o valor volta para a casa, descontado da gorjeta
            {tetoPct != null ? <> em parcelas de até <strong>{tetoPct.toLocaleString("pt-BR")}%</strong> da gorjeta do período</> : " em parcelas"}.
            Na saída, desconta o que couber na rescisão e o resto fica registrado como perdoado. Nunca sai do salário.
          </div>
        </div>
        {canCreate && !form && (
          <Button size="sm" leadingIcon={<Plus size={14} />} onClick={() => { setCancelando(null); setForm(vazio()); }}>Lançar cobrança</Button>
        )}
      </div>

      {form && (
        <form onSubmit={(e) => void salvar(e)} className="form-cobranca" style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", alignItems: "end" }}>
          {!form.id && (
            <div style={{ ...campo, gridColumn: "1 / -1" }}>
              <span style={mutedStyle}>Funcionário</span>
              <SeletorFuncionario pessoas={pessoas} valor={form.employeeId} autoFoco onEscolher={(id) => setForm({ ...form, employeeId: id })} />
            </div>
          )}
          <label style={campo}><span style={mutedStyle}>Data da ocorrência</span>
            <input style={inputStyle} type="date" required value={form.ocorrenciaEm} max={hoje()} onChange={(e) => setForm({ ...form, ocorrenciaEm: e.target.value })} />
          </label>
          <label style={campo}><span style={mutedStyle}>Mesa / comanda (opcional)</span>
            <input style={inputStyle} value={form.referencia} maxLength={60} placeholder="Ex.: mesa 12" onChange={(e) => setForm({ ...form, referencia: e.target.value })} />
          </label>
          <label style={{ ...campo, gridColumn: "span 2" }}><span style={mutedStyle}>O que foi cobrado errado</span>
            <input style={inputStyle} required minLength={3} maxLength={200} value={form.descricao} placeholder="Ex.: 2 sobremesas não lançadas" onChange={(e) => setForm({ ...form, descricao: e.target.value })} />
          </label>
          <label style={campo}><span style={mutedStyle}>Valor do prejuízo (R$)</span>
            <input style={inputStyle} type="number" required step="0.01" min="0.01" inputMode="decimal" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value })} />
          </label>
          <span style={{ ...mutedStyle, gridColumn: "1 / -1", fontSize: 12 }}>
            A parcela entra no período aberto mais antigo que cobre a data da ocorrência e segue nos próximos até quitar.
          </span>
          <div className="barra-lista">
            <Button type="submit" size="sm" disabled={ocupado}>{form.id ? "Salvar correção" : "Lançar"}</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setForm(null)}>Desistir</Button>
          </div>
        </form>
      )}

      {cancelando && (
        <form onSubmit={(e) => { e.preventDefault(); void cancelar(); }} className="barra-lista">
          <input autoFocus value={cancelando.motivo} minLength={5} maxLength={300} placeholder="Motivo do cancelamento (fica no histórico)"
            aria-label="Motivo do cancelamento da cobrança" onChange={(e) => setCancelando({ ...cancelando, motivo: e.target.value })} style={{ flex: 1, minWidth: 220 }} />
          <Button type="submit" size="sm" variant="danger" disabled={ocupado || cancelando.motivo.trim().length < 5}>Cancelar cobrança</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setCancelando(null)}>Voltar</Button>
        </form>
      )}

      <div className="barra-lista" style={{ justifyContent: "space-between" }}>
        <span style={mutedStyle}>
          {falhou ? <>Não foi possível carregar as cobranças. <button type="button" className="barra-lista-link" onClick={() => void carregar()}>Tentar de novo</button></>
            : lista == null ? "Carregando…" : <>Em aberto: <strong>{money(saldoAberto)}</strong></>}
        </span>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={verTodas} onChange={(e) => setVerTodas(e.target.checked)} /> Mostrar quitadas e canceladas
        </label>
      </div>

      {lista != null && visiveis.length === 0 ? (
        <div style={mutedStyle}>{verTodas ? "Nenhuma cobrança lançada." : "Nenhuma cobrança em aberto."}</div>
      ) : lista != null && (
        <div className="tabela-rolavel">
          <Table>
            <Table.Head>
              <Table.Row>
                <Table.Th>Data</Table.Th>
                <Table.Th align="left">Funcionário</Table.Th>
                <Table.Th align="left">O que foi</Table.Th>
                <Table.Th>Valor</Table.Th>
                <Table.Th>Descontado</Table.Th>
                <Table.Th>Saldo</Table.Th>
                <Table.Th>Situação</Table.Th>
                <Table.Th aria-label="Ações"> </Table.Th>
              </Table.Row>
            </Table.Head>
            <Table.Body>
              {visiveis.map((c) => (
                <Table.Row key={c.id} className={c.status === "CANCELADA" ? "linha-cancelada" : undefined}>
                  <Table.Td>{dia(c.ocorrenciaEm)}</Table.Td>
                  <Table.Td style={{ textAlign: "left" }}>{c.nome}</Table.Td>
                  <Table.Td style={{ textAlign: "left" }}>
                    {c.descricao}{c.referencia && <span style={mutedStyle}> · {c.referencia}</span>}
                    {c.parcelas.length > 0 && (
                      <div style={{ ...mutedStyle, fontSize: 12 }}>
                        Parcelas: {c.parcelas.map((p) => `${p.competencia} ${money(p.valor)}`).join(" · ")}
                      </div>
                    )}
                    {c.perdoado > 0 && <div style={{ ...mutedStyle, fontSize: 12 }}>Perdoado na saída: {money(c.perdoado)}</div>}
                    {c.motivoCancelamento && <div style={{ ...mutedStyle, fontSize: 12 }}>Cancelada por {c.canceladoPor}: {c.motivoCancelamento}</div>}
                  </Table.Td>
                  <Table.Td>{money(c.valorTotal)}</Table.Td>
                  <Table.Td>{money(c.jaDescontado)}</Table.Td>
                  <Table.Td style={{ fontWeight: 700 }}>{money(c.saldo)}</Table.Td>
                  <Table.Td><StatusBadge tone={TOM[c.status]}>{ROTULO[c.status]}</StatusBadge></Table.Td>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>
                    {c.status === "ABERTA" && (
                      <>
                        {canEdit && <button type="button" className="botao-desfazer" aria-label={`Corrigir cobrança de ${c.nome}`} title="Corrigir"
                          onClick={() => {
                            setCancelando(null);
                            setForm({ id: c.id, employeeId: c.employeeId, ocorrenciaEm: c.ocorrenciaEm, referencia: c.referencia ?? "", descricao: c.descricao, valor: String(c.valorTotal) });
                          }}>
                          <Pencil size={14} /><span className="acao-texto">corrigir</span>
                        </button>}
                        {canDelete && <button type="button" className="botao-desfazer" aria-label={`Cancelar cobrança de ${c.nome}`} title="Cancelar (fica no histórico)"
                          onClick={() => { setForm(null); setCancelando({ id: c.id, motivo: "" }); }}>
                          <Ban size={14} /><span className="acao-texto">cancelar</span>
                        </button>}
                      </>
                    )}
                  </Table.Td>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
    </section>
  );
}
