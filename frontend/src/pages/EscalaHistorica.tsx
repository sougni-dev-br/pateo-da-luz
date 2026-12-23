import { Download, History } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  type Employee, type EscalaHistorica as Consulta, baixarEscalaHistoricaCsv, getEmployees, getEscalaHistorica, salvarArquivo,
} from "../api/client";
import { Notice, useNotice } from "../components/Notice";
import { Alert, Button, EmptyState } from "../design-system";
import { DIA_SEMANA, ROTULO_ORIGEM, ROTULO_SITUACAO, SITUACOES_DO_RESUMO, dataBr, tomDaSituacao } from "./escala/historicoRotulos";
import { ROTAS_RH } from "./rh/rotasRh";

// Escala histórica: como foi a escala de QUALQUER funcionário (ativo ou desligado) num período, dia a dia,
// com a origem de cada dia (escala, ponto, férias ou presumido). Só leitura.

const nomeDe = (e: Employee) => e.displayName?.trim() || `${e.firstName} ${e.lastName}`.trim();
const hojeIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const primeiroDoMes = (iso: string) => `${iso.slice(0, 8)}01`;

export function EscalaHistorica() {
  const { notice, setNotice } = useNotice();
  const [funcionarios, setFuncionarios] = useState<Employee[]>([]);
  const [busca, setBusca] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [from, setFrom] = useState(primeiroDoMes(hojeIso()));
  const [to, setTo] = useState(hojeIso());
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    getEmployees({ includeInactive: true })
      .then((lista) => setFuncionarios([...lista].sort((a, b) => nomeDe(a).localeCompare(nomeDe(b)))))
      .catch((e: unknown) => setErro(e instanceof Error ? e.message : "Não foi possível carregar os funcionários."));
  }, []);

  const opcoes = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return funcionarios.filter((f) => !termo || nomeDe(f).toLowerCase().includes(termo));
  }, [funcionarios, busca]);

  const periodoOk = !!employeeId && !!from && !!to && from <= to;

  async function consultar() {
    if (!periodoOk) return;
    setCarregando(true);
    setErro(null);
    try {
      setConsulta(await getEscalaHistorica(employeeId, from, to));
    } catch (e) {
      setConsulta(null);
      setErro(e instanceof Error ? e.message : "Não foi possível consultar a escala.");
    } finally {
      setCarregando(false);
    }
  }

  async function baixar() {
    if (!periodoOk) return;
    try {
      salvarArquivo(await baixarEscalaHistoricaCsv(employeeId, from, to), `escala-historica-${from}-a-${to}.csv`);
    } catch (e) {
      setNotice({ tone: "error", message: e instanceof Error ? e.message : "Não foi possível baixar o arquivo." });
    }
  }

  return (
    <section className="panel">
      <Notice notice={notice} />
      <div className="panel-heading">
        <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><History size={18} /> Escala histórica</h2>
        <Link to={ROTAS_RH.escala}>Voltar à escala do mês</Link>
      </div>
      <p style={{ opacity: 0.8, maxWidth: 760 }}>
        Mostra, dia a dia, o que o ERP sabe de qualquer funcionário, inclusive de quem já saiu — e de onde vem cada informação.
        Dia sem registro aparece como “Sem registro”: o ERP não afirma o que ninguém lançou.
      </p>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", margin: "12px 0" }}>
        <label style={{ display: "grid", gap: 4 }}>Buscar
          <input aria-label="Buscar funcionário" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome" />
        </label>
        <label style={{ display: "grid", gap: 4 }}>Funcionário
          <select aria-label="Funcionário" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">Escolha…</option>
            {opcoes.map((f) => (
              <option key={f.id} value={f.id}>{nomeDe(f)}{f.isActive ? "" : " (desligado)"}</option>
            ))}
          </select>
        </label>
        <label style={{ display: "grid", gap: 4 }}>De
          <input type="date" aria-label="De" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label style={{ display: "grid", gap: 4 }}>Até
          <input type="date" aria-label="Até" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <Button onClick={consultar} disabled={!periodoOk || carregando}>{carregando ? "Consultando…" : "Consultar"}</Button>
        <Button variant="secondary" leadingIcon={<Download size={14} />} onClick={baixar} disabled={!periodoOk}>Baixar planilha (CSV)</Button>
      </div>

      {erro ? <Alert tone="error">{erro}</Alert> : null}
      {!consulta && !erro ? <EmptyState title="Escolha um funcionário e o período" description="Funciona também para quem já foi desligado." /> : null}

      {consulta ? (
        <>
          <p>
            <strong>{consulta.funcionario.nome}</strong>
            {consulta.funcionario.ativo ? "" : " · desligado"}
            {consulta.funcionario.admissao ? ` · admissão ${dataBr(consulta.funcionario.admissao)}` : ""}
            {consulta.funcionario.desligamento ? ` · desligamento ${dataBr(consulta.funcionario.desligamento)}` : ""}
          </p>
          <ul aria-label="Resumo do período" style={{ display: "flex", gap: 8, flexWrap: "wrap", listStyle: "none", padding: 0 }}>
            {SITUACOES_DO_RESUMO.filter((s) => consulta.resumo[s] > 0).map((s) => (
              <li key={s} style={{ border: `1px solid ${tomDaSituacao(s)}`, color: tomDaSituacao(s), borderRadius: 999, padding: "2px 10px" }}>
                {ROTULO_SITUACAO[s]}: <strong>{consulta.resumo[s]}</strong>
              </li>
            ))}
          </ul>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr><th align="left">Data</th><th align="left">Dia</th><th align="left">Situação</th><th align="left">Origem do dado</th><th align="left">Observação</th></tr>
            </thead>
            <tbody>
              {consulta.dias.map((d) => (
                <tr key={d.date} style={{ borderTop: "1px solid var(--border)" }}>
                  <td>{dataBr(d.date)}</td>
                  <td>{DIA_SEMANA[d.diaSemana]}</td>
                  <td style={{ color: tomDaSituacao(d.situacao), fontWeight: 600 }}>{ROTULO_SITUACAO[d.situacao]}</td>
                  <td>{ROTULO_ORIGEM[d.origem]}</td>
                  <td>{[d.feriado, d.diaDoDesligamento ? "Dia do desligamento" : null, d.divergencia].filter(Boolean).join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </section>
  );
}
