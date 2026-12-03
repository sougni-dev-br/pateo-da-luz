import { useState } from "react";
import { setEventCoalition, type EventSearchResult } from "../../../api/client";
import { Alert, Button } from "../../../design-system";

type Props = { r: EventSearchResult; podeEditar: boolean; onAbrir: (seriesId: string) => void; onMudou: () => void };

const dias = (n: number) => `${n} ${n === 1 ? "dia" : "dias"}`;

// Quem estava junto: os coligados (feitos como um evento só) e os que apenas caíram nos mesmos dias.
export function Coligacao({ r, podeEditar, onAbrir, onMudou }: Props) {
  const [escolha, setEscolha] = useState<Set<string> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const candidatos = [
    ...r.coligados.map((c) => ({ editionId: c.editionId, nome: c.seriesName })),
    ...r.juntos.map((j) => ({ editionId: j.editionId, nome: j.seriesName })),
  ];

  const marcar = (id: string) => setEscolha((atual) => {
    const nova = new Set(atual);
    if (!nova.delete(id)) nova.add(id);
    return nova;
  });

  async function salvar() {
    if (!escolha) return;
    setSalvando(true);
    setErro(null);
    try {
      await setEventCoalition(r.editionId, [...escolha]);
      setEscolha(null);
      onMudou();
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível salvar a coligação.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="evt-juntos">
      {r.coligados.length > 0 && (
        <>
          <span className="evt-secao">Coligação</span>
          <ul>
            {r.coligados.map((c) => (
              <li key={c.editionId}>
                <button type="button" className="evt-link" onClick={() => onAbrir(c.seriesId)}>{c.seriesName}</button>
                <small>o movimento acima é dos eventos juntos, contado uma vez</small>
              </li>
            ))}
          </ul>
        </>
      )}
      <span className="evt-secao">{r.coligados.length > 0 ? "Também nos mesmos dias" : "Junto com"}</span>
      {r.juntos.length === 0 ? <span className="evt-sem">nenhum outro evento nesses dias</span> : (
        <ul>
          {r.juntos.map((j) => (
            <li key={j.seriesId}>
              <button type="button" className="evt-link" onClick={() => onAbrir(j.seriesId)}>{j.seriesName}</button>
              <small>{dias(j.diasJuntos)} em comum{j.totalDias === null ? "" : ` · evento de ${dias(j.totalDias)}`}</small>
            </li>
          ))}
        </ul>
      )}

      {podeEditar && candidatos.length > 0 && escolha === null && (
        <button type="button" className="evt-link evt-link-pequeno" onClick={() => setEscolha(new Set(r.coligados.map((c) => c.editionId)))}>
          {r.coligados.length > 0 ? "Alterar coligação" : "Marcar como coligação"}
        </button>
      )}
      {escolha !== null && (
        <fieldset className="evt-sugestoes">
          <legend>Feitos junto com este (coligação)</legend>
          {candidatos.map((c) => (
            <label key={c.editionId}><input type="checkbox" checked={escolha.has(c.editionId)} onChange={() => marcar(c.editionId)} />{c.nome}</label>
          ))}
          {erro && <Alert tone="error">{erro}</Alert>}
          <div className="evt-form-acoes">
            <Button variant="secondary" size="sm" onClick={() => { setEscolha(null); setErro(null); }}>Cancelar</Button>
            <Button size="sm" disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar coligação"}</Button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
