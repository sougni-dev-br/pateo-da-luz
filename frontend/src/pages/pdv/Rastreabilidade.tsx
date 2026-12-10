import { Download } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { pdv, type EventoDaTrilha, type FiltroDaTrilha, type OpcoesDaTrilha } from "../../api/pdv";
import { Alert, Button, EmptyState, Select, TextField } from "../../design-system";
import { hojeEmSaoPaulo } from "./ResumosEnviados";
import { useAcao } from "./useAcao";

/** Consulta da trilha do PDV: o que aconteceu, quando, quem fez e de onde. Só leitura; exporta CSV. */
/** Abre no dia operacional do turno aberto (depois da meia-noite ainda é o dia anterior); sem turno, hoje. */
export function Rastreabilidade({ diaDoTurno, semCsv = false }: { diaDoTurno?: string | null; semCsv?: boolean }) {
  const [filtro, setFiltro] = useState<FiltroDaTrilha>(() => ({ dia: diaDoTurno ?? hojeEmSaoPaulo() }));
  const [opcoes, setOpcoes] = useState<OpcoesDaTrilha | null>(null);
  const [eventos, setEventos] = useState<EventoDaTrilha[] | null>(null);
  const [proximo, setProximo] = useState<string | null>(null);
  const { ocupado, erro, rodar } = useAcao();
  const diaValido = Boolean(filtro.dia && /^\d{4}-\d{2}-\d{2}$/.test(filtro.dia));

  // Opções do dia: falha não trava a consulta (os filtros só ficam vazios).
  useEffect(() => {
    if (!diaValido) return;
    let vigente = true;
    setOpcoes(null);
    pdv.opcoesDaTrilha(filtro.dia!).then((o) => { if (vigente) setOpcoes(o); }, () => { if (vigente) setOpcoes(null); });
    return () => { vigente = false; };
  }, [filtro.dia, diaValido]);

  // Só a resposta da busca mais recente entra na tela: filtros trocados em sequência não se misturam.
  const busca = useRef(0);
  const buscar = useCallback(() => {
    const minha = ++busca.current;
    return rodar(async () => {
      const pagina = await pdv.trilha(filtro);
      if (minha !== busca.current) return;
      setEventos(pagina.eventos);
      setProximo(pagina.proximo);
    });
  }, [rodar, filtro]);
  useEffect(() => { if (diaValido) void buscar(); }, [buscar, diaValido]);

  const mais = () => {
    const minha = busca.current;
    return rodar(async () => {
      if (!proximo) return;
      const pagina = await pdv.trilha(filtro, proximo);
      if (minha !== busca.current) return;
      setEventos((atuais) => [...(atuais ?? []), ...pagina.eventos]);
      setProximo(pagina.proximo);
    });
  };

  // Trocar o dia limpa o resto: turno, caixa e pessoa de um dia não valem no outro.
  const mudar = (campo: keyof FiltroDaTrilha, valor: string) =>
    setFiltro((f) => (campo === "dia" ? { dia: valor } : { ...f, [campo]: valor || undefined, ...(campo === "turnoId" ? { caixaId: undefined } : {}) }));
  const caixas = opcoes?.caixas.filter((c) => !filtro.turnoId || c.turnoId === filtro.turnoId) ?? [];
  const nomeDoTurno = (id: string | null) => opcoes?.turnos.find((t) => t.id === id)?.numero;

  return (
    <div className="pdv-rastreio">
      <div className="pdv-filtros" role="search" aria-label="Filtros da rastreabilidade">
        <TextField label="Dia" type="date" value={filtro.dia ?? ""} max={hojeEmSaoPaulo()} onChange={(e) => mudar("dia", e.target.value)} />
        <Select label="Turno" value={filtro.turnoId ?? ""} placeholder="Todos" onChange={(e) => mudar("turnoId", e.target.value)}
          options={opcoes?.turnos.map((t) => ({ value: t.id, label: `${t.numero}º turno` })) ?? []} />
        <Select label="Caixa" value={filtro.caixaId ?? ""} placeholder="Todos" onChange={(e) => mudar("caixaId", e.target.value)}
          options={caixas.map((c) => ({ value: c.id, label: filtro.turnoId ? c.nome : `${c.nome} · ${nomeDoTurno(c.turnoId) ?? "?"}º turno` }))} />
        <Select label="Pessoa" value={filtro.operadorId ?? ""} placeholder="Todas" onChange={(e) => mudar("operadorId", e.target.value)}
          options={opcoes?.pessoas.map((p) => ({ value: p.id, label: p.nome })) ?? []} />
        <Select label="Terminal" value={filtro.terminalId ?? ""} placeholder="Todos" onChange={(e) => mudar("terminalId", e.target.value)}
          options={opcoes?.terminais.map((t) => ({ value: t.id, label: t.nome })) ?? []} />
        <Select label="Ação" value={filtro.tipo ?? ""} placeholder="Todas" onChange={(e) => mudar("tipo", e.target.value)}
          options={opcoes?.tipos.map((t) => ({ value: t.tipo, label: t.acao })) ?? []} />
        {!semCsv && (
          <Button variant="secondary" leadingIcon={<Download size={14} aria-hidden />} disabled={ocupado || !diaValido || !eventos?.length}
            onClick={() => void rodar(() => pdv.baixarTrilha(filtro))}>Baixar CSV</Button>
        )}
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      {!diaValido && <Alert tone="info">Escolha o dia.</Alert>}
      {eventos?.length === 0 && <EmptyState title="Nada registrado com estes filtros" description="Mude o dia ou tire algum filtro." />}
      {eventos && eventos.length > 0 && (
        <div className="pdv-tabela-rolagem">
          <table className="pdv-tabela-trilha">
            <thead>
              <tr><th scope="col">Hora</th><th scope="col">Quem</th><th scope="col">Ação</th><th scope="col">Detalhe</th><th scope="col">Terminal</th><th scope="col">Turno</th></tr>
            </thead>
            <tbody>
              {eventos.map((e) => (
                <tr key={e.id}>
                  <td><time dateTime={e.em}>{e.hora}</time></td>
                  <td>{e.operador ?? "—"}{e.forma === "SENHA_PDV" && <small> · senha do PDV</small>}</td>
                  <td>{e.acao}</td>
                  <td>{e.detalhe || <span className="pdv-muted">—</span>}{e.supervisor && <small> · autorizado por {e.supervisor}</small>}</td>
                  <td>{e.terminal ?? "—"}</td>
                  <td>{nomeDoTurno(e.turnoId) ? `${nomeDoTurno(e.turnoId)}º` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {proximo && <Button variant="secondary" disabled={ocupado} onClick={() => void mais()}>{ocupado ? "Carregando…" : "Carregar mais"}</Button>}
      <p className="pdv-muted">Valores de sangria, contagem e conferência aparecem só para quem confere caixa.</p>
    </div>
  );
}
