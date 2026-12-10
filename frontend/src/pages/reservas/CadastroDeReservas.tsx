// Tipos, ambientes e origens: nada se apaga, desativa-se.
import { useState, type FormEvent } from "react";

import { TURNOS, salvarItemDeCadastro, type Ambiente, type Cadastro, type ItemDeCadastro, type Origem, type TipoDeReserva, type Turno } from "../../api/reservations";
import { Alert, Button, Select, StatusBadge, TextField } from "../../design-system";
import { ROTULO_DO_TURNO } from "./formato";
import { mensagemDe } from "./useCarga";

type Item = TipoDeReserva | Ambiente | Origem;
type Props = { titulo: string; novo: string; cadastro: Cadastro; itens: Item[]; onGravou: () => void };

const COR_INICIAL = "#2F5F98";

function resumo(item: Item) {
  if ("color" in item) {
    return [item.isEvent ? "Evento" : "", item.defaultShift ? ROTULO_DO_TURNO[item.defaultShift] : ""].filter(Boolean).join(" · ");
  }
  if ("capacity" in item) return item.capacity ? `${item.capacity} lugares` : "Capacidade não informada";
  return "";
}

export function CadastroDeReservas({ titulo, novo, cadastro, itens, onGravou }: Props) {
  // "" = incluindo um novo.
  const [editando, setEditando] = useState<string | null>(null);
  const idTitulo = `rs-cadastro-${cadastro}`;
  const proximaOrdem = itens.reduce((maior, i) => Math.max(maior, i.sortOrder + 1), 0);
  const formulario = (item: Item | null) => (
    <Formulario key={item?.id ?? "novo"} cadastro={cadastro} item={item} ordem={item?.sortOrder ?? proximaOrdem}
      onCancelar={() => setEditando(null)} onGravou={() => { setEditando(null); onGravou(); }} />
  );

  return (
    <section className="rs-secao" aria-labelledby={idTitulo}>
      <header className="rs-secao-topo">
        <h3 id={idTitulo}>{titulo}</h3>
        <Button variant="secondary" size="sm" onClick={() => setEditando("")}>{novo}</Button>
      </header>
      {editando === "" && formulario(null)}
      {itens.length === 0 && editando !== "" && <p className="rs-vazio">Nada cadastrado ainda.</p>}
      <ul className="rs-cadastro">
        {itens.map((item) => (
          <li key={item.id}>
            {editando === item.id ? formulario(item) : (
              <div className="rs-item">
                {"color" in item && <span className="rs-cor" style={{ background: item.color }} aria-hidden="true" />}
                <span className="rs-item-nome"><strong>{item.name}</strong><small>{resumo(item)}</small></span>
                {!item.isActive && <StatusBadge tone="neutral">Inativo</StatusBadge>}
                <Button variant="secondary" size="sm" aria-label={`Editar ${item.name}`} onClick={() => setEditando(item.id)}>Editar</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

type PropsDoFormulario = { cadastro: Cadastro; item: Item | null; ordem: number; onCancelar: () => void; onGravou: () => void };

function Formulario({ cadastro, item, ordem, onCancelar, onGravou }: PropsDoFormulario) {
  const tipo = item && "color" in item ? item : null;
  const ambiente = item && "capacity" in item ? item : null;
  const [nome, setNome] = useState(item?.name ?? "");
  const [ativo, setAtivo] = useState(item?.isActive ?? true);
  const [cor, setCor] = useState(tipo?.color ?? COR_INICIAL);
  const [evento, setEvento] = useState(tipo?.isEvent ?? false);
  const [turno, setTurno] = useState<Turno | "">(tipo?.defaultShift ?? "");
  const [capacidade, setCapacidade] = useState(ambiente?.capacity ? String(ambiente.capacity) : "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const dados = (): ItemDeCadastro => {
    const base = { name: nome, isActive: ativo, sortOrder: ordem };
    if (cadastro === "types") return { ...base, color: cor, isEvent: evento, defaultShift: turno || null };
    if (cadastro === "areas") return { ...base, capacity: capacidade.trim() ? Number(capacidade) : null };
    return base;
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const lugares = (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('input[type="number"]');
    if (cadastro === "areas" && (lugares?.validity.badInput || (capacidade.trim() && !(Number.isInteger(Number(capacidade)) && Number(capacidade) > 0)))) {
      setErro("A capacidade é um número inteiro maior que zero, ou fica em branco.");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await salvarItemDeCadastro(cadastro, dados(), item?.id);
      onGravou();
    } catch (falha) {
      setErro(mensagemDe(falha, "Não consegui salvar."));
      setSalvando(false);
    }
  };

  return (
    <form className="rs-edicao" onSubmit={salvar} noValidate>
      <div className="rs-linha">
        <TextField label="Nome" autoFocus maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} />
        {cadastro === "types" && (
          <>
            <TextField label="Cor" type="color" containerClassName="rs-campo-cor" value={cor} onChange={(e) => setCor(e.target.value)} />
            <Select label="Turno sugerido" value={turno} onChange={(e) => setTurno(e.target.value as Turno | "")}
              options={[{ value: "", label: "Nenhum" }, ...TURNOS.map((t) => ({ value: t, label: ROTULO_DO_TURNO[t] }))]} />
          </>
        )}
        {cadastro === "areas" && (
          <TextField label="Capacidade" type="number" inputMode="numeric" min={1} value={capacidade} onChange={(e) => setCapacidade(e.target.value)} />
        )}
      </div>
      <div className="rs-linha rs-marcas">
        {cadastro === "types" && (
          <label className="rs-marcar"><input type="checkbox" checked={evento} onChange={(e) => setEvento(e.target.checked)} />É evento (permite orçamento)</label>
        )}
        <label className="rs-marcar"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />Ativo</label>
      </div>
      {erro && <Alert tone="error" role="alert">{erro}</Alert>}
      <div className="rs-salvar-botoes">
        <Button variant="secondary" onClick={onCancelar}>Cancelar</Button>
        <Button type="submit" disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}
