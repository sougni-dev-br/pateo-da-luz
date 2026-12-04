import { useEffect, useRef, useState, type FormEvent } from "react";

import type { OrigemDoCliente } from "../../../api/customers";
import { Button, Select, TextField } from "../../../design-system";
import { DIAS_SEM_VIR, MESES, type FiltrosDeClientes, type SimOuNao } from "./filtros";

/** Espera a pessoa parar de digitar antes de buscar. */
const PAUSA_MS = 500;

type Props = {
  filtros: FiltrosDeClientes;
  origens: OrigemDoCliente[];
  podeVerReservas: boolean;
  onMudar: (parte: Partial<FiltrosDeClientes>) => void;
};

export function FiltrosDaLista({ filtros, origens, podeVerReservas, onMudar }: Props) {
  const [texto, setTexto] = useState({ q: filtros.q, tag: filtros.tag });
  const pendente = texto.q !== filtros.q || texto.tag !== filtros.tag;
  // Sempre a versão do último desenho: a busca adiada não pode desfazer um filtro escolhido durante a pausa.
  const mudar = useRef(onMudar);
  mudar.current = onMudar;

  useEffect(() => setTexto({ q: filtros.q, tag: filtros.tag }), [filtros.q, filtros.tag]);
  useEffect(() => {
    if (!pendente) return;
    const espera = window.setTimeout(() => mudar.current(texto), PAUSA_MS);
    return () => window.clearTimeout(espera);
  }, [texto, pendente]);

  /** Escolher uma opção leva junto o que já foi digitado. */
  const escolher = (parte: Partial<FiltrosDeClientes>) => onMudar({ ...texto, ...parte });
  const enviar = (evento: FormEvent) => {
    evento.preventDefault();
    onMudar(texto);
  };
  const limpar = () => {
    setTexto({ q: "", tag: "" });
    onMudar({ q: "", tag: "", origem: "", mes: "", aceite: "", inativo: "", faltas: "" });
  };
  const usaMais = Boolean(filtros.tag || filtros.origem || filtros.mes || filtros.aceite || filtros.inativo || filtros.faltas);
  // Abre sozinho quando há filtro em uso, mas só fecha quando a pessoa fechar.
  const [aberto, setAberto] = useState(usaMais);
  useEffect(() => { if (usaMais) setAberto(true); }, [usaMais]);

  return (
    <form className="cl-filtros" role="search" onSubmit={enviar}>
      <TextField label="Nome, empresa ou telefone" type="search" maxLength={80} autoComplete="off" containerClassName="cl-busca"
        value={texto.q} onChange={(e) => setTexto((t) => ({ ...t, q: e.target.value }))} />
      <details className="rs-detalhes cl-mais" open={aberto} onToggle={(e) => setAberto(e.currentTarget.open)}>
        <summary>Mais filtros</summary>
        <div className="rs-linha">
          <Select label="Origem" value={filtros.origem} onChange={(e) => escolher({ origem: e.target.value })}
            options={[{ value: "", label: "Todas" }, ...origens.map((o) => ({ value: o.id, label: o.name }))]} />
          <Select label="Mês de aniversário" value={filtros.mes} onChange={(e) => escolher({ mes: e.target.value })}
            options={[{ value: "", label: "Todos" }, ...MESES.map((nome, i) => ({ value: String(i + 1), label: nome }))]} />
          <Select label="Recebe divulgação" value={filtros.aceite} onChange={(e) => escolher({ aceite: e.target.value as SimOuNao })}
            options={[{ value: "", label: "Todos" }, { value: "sim", label: "Autorizou" }, { value: "nao", label: "Não autorizou" }]} />
          <TextField label="Tag" maxLength={40} autoComplete="off" value={texto.tag} onChange={(e) => setTexto((t) => ({ ...t, tag: e.target.value }))} />
          {podeVerReservas && (
            <>
              <Select label="Sem vir há" value={filtros.inativo} onChange={(e) => escolher({ inativo: e.target.value })}
                options={[{ value: "", label: "Qualquer prazo" }, ...DIAS_SEM_VIR.map((d) => ({ value: d, label: `${d} dias ou mais` }))]} />
              <Select label="Não comparecimento" value={filtros.faltas} onChange={(e) => escolher({ faltas: e.target.value as SimOuNao })}
                options={[{ value: "", label: "Todos" }, { value: "sim", label: "Já faltou" }, { value: "nao", label: "Nunca faltou" }]} />
            </>
          )}
        </div>
        {!podeVerReservas && <p className="rs-sub">Os filtros por visitas e faltas precisam de acesso a Reservas.</p>}
        <div className="rs-botoes rs-botoes--fim">
          <Button variant="secondary" size="sm" onClick={limpar}>Limpar filtros</Button>
        </div>
      </details>
      {/* Sem um botão de envio, o Enter (e o "buscar" do teclado do celular) não faz nada. */}
      <button type="submit" className="cl-oculto" tabIndex={-1}>Buscar</button>
    </form>
  );
}
