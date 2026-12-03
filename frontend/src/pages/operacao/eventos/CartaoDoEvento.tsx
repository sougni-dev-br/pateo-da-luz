import { useEffect, useRef } from "react";
import { Trash2 } from "lucide-react";
import { matchEventSeries, type EventOrigin } from "../../../api/client";
import { Button, Select, TextField, Textarea } from "../../../design-system";
import { ORIGEM, dataBr, opcoes } from "./formato";
import { proximoTitulo, type Rascunho } from "./lancamento";

type Props = {
  rascunho: Rascunho;
  indice: number;
  total: number;
  inicioEfetivo: string;
  onMudar: (muda: (r: Rascunho) => Partial<Rascunho>) => void;
  onRemover: () => void;
};

// Um evento do lançamento. O nome é casado com os eventos já conhecidos para que a edição
// nova entre na mesma ficha das anteriores ("como foi no ano passado").
export function CartaoDoEvento({ rascunho: r, indice, total, inicioEfetivo, onMudar, onRemover }: Props) {
  const mudar = (parte: Partial<Rascunho>) => onMudar(() => parte);
  const avisar = useRef(onMudar);
  avisar.current = onMudar;

  useEffect(() => {
    if (r.titulo.trim().length < 3) { avisar.current(() => ({ sugestoes: [], serie: undefined })); return undefined; }
    // Resposta que chega depois de a pessoa continuar digitando é descartada, para não trocar
    // a lista (nem a escolha marcada) por sugestões de um nome que já não está no campo.
    let valida = true;
    const espera = setTimeout(() => {
      matchEventSeries(r.titulo).then((s) => {
        if (!valida) return;
        avisar.current((atual) => ({
          sugestoes: s,
          serie: atual.serie !== undefined && s.some((x) => x.id === atual.serie) ? atual.serie : s.find((x) => x.exato)?.id,
        }));
      }).catch(() => { if (valida) avisar.current(() => ({ sugestoes: [] })); });
    }, 300);
    return () => { valida = false; clearTimeout(espera); };
  }, [r.titulo]);

  const escolhida = r.sugestoes.find((s) => s.id === r.serie);
  const ultima = escolhida?.ultima;
  const varios = total > 1;

  return (
    <fieldset className={varios ? "evt-cartao" : "evt-cartao evt-cartao-unico"} aria-label={`Evento ${indice + 1}`}>
      {varios && (
        <div className="evt-cartao-topo">
          <h3 className="evt-secao">Evento {indice + 1}</h3>
          <Button variant="secondary" size="sm" iconOnly aria-label={`Tirar o evento ${indice + 1}`} onClick={onRemover}><Trash2 size={15} /></Button>
        </div>
      )}
      <TextField label="Nome do evento" value={r.titulo} autoFocus required maxLength={200}
        placeholder="Ex.: 12º Congresso Paulista de Exemplo" onChange={(e) => mudar({ titulo: e.target.value })} />

      {r.sugestoes.length > 0 && (
        <fieldset className="evt-sugestoes">
          <legend>Já conhecemos este evento?</legend>
          {r.sugestoes.map((s) => (
            <label key={s.id}>
              <input type="radio" name={`serie-${r.chave}`} checked={r.serie === s.id} onChange={() => mudar({ serie: s.id })} />
              <span>É uma nova edição de <strong>{s.name}</strong>{s.exato ? " (mesmo nome)" : ""}</span>
            </label>
          ))}
          <label>
            <input type="radio" name={`serie-${r.chave}`} checked={r.serie === null} onChange={() => mudar({ serie: null })} />
            <span>Não, é um evento novo</span>
          </label>
          {ultima && (
            <div className="evt-ultima">
              <small>Última: {ultima.title}, em {dataBr(ultima.startDate)}</small>
              <button type="button" className="evt-link evt-link-pequeno" onClick={() => onMudar((a) => ({
                titulo: proximoTitulo(ultima.title, ultima.startDate, inicioEfetivo),
                andar: a.andar || ultima.floor || "",
                contato: a.contato || ultima.contact || "",
              }))}>Aproveitar nome, andar e contato</button>
            </div>
          )}
        </fieldset>
      )}

      {indice > 0 && (
        <label className="evt-marcar">
          <input type="checkbox" checked={r.mesmasDatas} onChange={(e) => mudar(e.target.checked ? { mesmasDatas: true } : { mesmasDatas: false, inicio: inicioEfetivo, fim: inicioEfetivo })} />
          Mesmas datas do evento 1
        </label>
      )}
      <div className="evt-form-linha">
        {!(indice > 0 && r.mesmasDatas) && (
          <>
            <TextField label="Início" type="date" value={r.inicio} required onChange={(e) => { const v = e.target.value; onMudar((a) => ({ inicio: v, fim: a.fim < v ? v : a.fim })); }} />
            <TextField label="Fim" type="date" value={r.fim} min={r.inicio} required onChange={(e) => mudar({ fim: e.target.value })} />
          </>
        )}
        <TextField label="Público anunciado" value={r.publico} inputMode="numeric" placeholder="1200" onChange={(e) => mudar({ publico: e.target.value })} />
      </div>

      <details className="evt-mais">
        <summary>Andar, contato, origem e observações{r.andar || r.contato || r.notas ? " (preenchidos)" : ""}</summary>
        <div className="evt-form">
          <div className="evt-form-linha">
            <TextField label="Andar" value={r.andar} maxLength={60} placeholder="4º andar" onChange={(e) => mudar({ andar: e.target.value })} />
            <TextField label="Contato da organização" value={r.contato} maxLength={200} onChange={(e) => mudar({ contato: e.target.value })} />
            {!r.serie && <Select label="Origem" value={r.origem} onChange={(e) => mudar({ origem: e.target.value as EventOrigin })} options={opcoes(ORIGEM)} />}
          </div>
          <Textarea label="Observações" value={r.notas} rows={3} maxLength={4000} onChange={(e) => mudar({ notas: e.target.value })}
            placeholder="Área do evento, horários, se vai servir almoço lá dentro…" />
        </div>
      </details>
    </fieldset>
  );
}
