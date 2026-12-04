import { useState } from "react";

import { TextField } from "../../design-system";

const COM_FILTRO_A_PARTIR_DE = 9;
const semAcento = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

type Props = { legenda: string; opcoes: Array<{ id: string; nome: string }>; marcados: string[]; vazio: string; aoMudar: (marcados: string[]) => void };

/** Lista de caixas de marcar, com filtro quando fica grande. */
export function SeletorDeMarcas({ legenda, opcoes, marcados, vazio, aoMudar }: Props) {
  const [filtro, setFiltro] = useState("");
  const visiveis = filtro.trim() ? opcoes.filter((o) => semAcento(o.nome).includes(semAcento(filtro.trim()))) : opcoes;
  const alternar = (id: string) => aoMudar(marcados.includes(id) ? marcados.filter((x) => x !== id) : [...marcados, id]);
  return (
    <fieldset className="cal-marcas">
      <legend>{legenda}{marcados.length > 0 && ` (${marcados.length} marcado${marcados.length > 1 ? "s" : ""})`}</legend>
      {opcoes.length >= COM_FILTRO_A_PARTIR_DE && (
        // Enter no filtro não pode salvar o formulário.
        <TextField label={`Filtrar ${legenda.toLowerCase()}`} type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      )}
      {opcoes.length === 0 ? <p className="cal-nota">{vazio}</p> : (
        <ul>
          {visiveis.map((o) => (
            <li key={o.id}><label><input type="checkbox" checked={marcados.includes(o.id)} onChange={() => alternar(o.id)} /> <span>{o.nome}</span></label></li>
          ))}
        </ul>
      )}
      {opcoes.length > 0 && visiveis.length === 0 && <p className="cal-nota">Nada com esse nome.</p>}
    </fieldset>
  );
}
