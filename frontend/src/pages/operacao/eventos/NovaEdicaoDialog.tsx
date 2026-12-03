import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { getEventsOnPeriod, launchEvents, type EventOnPeriod } from "../../../api/client";
import { Dialog } from "../../../components/ui/Dialog";
import { Alert, Button } from "../../../design-system";
import { CartaoDoEvento } from "./CartaoDoEvento";
import { NoMesmoPeriodo } from "./NoMesmoPeriodo";
import { MAXIMO_POR_LANCAMENTO, datasDe, montarLancamento, nosMesmosDias, novoRascunho, pendencia, periodosDe, semOEvento, type Rascunho } from "./lancamento";

type Props = {
  aberto: boolean;
  mesSugerido: { ano: number; mes: number };
  /** Quando o lançamento começa a partir de um dia da agenda. */
  dataSugerida?: string | null;
  podeEditar: boolean;
  onFechar: () => void;
  onCriada: () => void;
};

// Lançar a circular: um ou vários eventos, vendo quem já está nos mesmos dias e marcando a coligação.
export function NovaEdicaoDialog({ aberto, mesSugerido, dataSugerida, podeEditar, onFechar, onCriada }: Props) {
  const [rascunhos, setRascunhos] = useState<Rascunho[]>([]);
  const [existentes, setExistentes] = useState<EventOnPeriod[]>([]);
  const [juntarCom, setJuntarCom] = useState<string[]>([]);
  const [semLista, setSemLista] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const proxima = useRef(1);

  useEffect(() => {
    if (!aberto) return;
    const data = dataSugerida ?? `${mesSugerido.ano}-${String(mesSugerido.mes).padStart(2, "0")}-01`;
    proxima.current = 1;
    setRascunhos([novoRascunho(0, data)]); setExistentes([]); setJuntarCom([]); setSemLista(false); setErro(null);
  }, [aberto, mesSugerido.ano, mesSugerido.mes, dataSugerida]);

  // Um pedido por período: eventos distantes entre si não viram um intervalo enorme.
  const periodos = periodosDe(rascunhos).join(",");
  useEffect(() => {
    if (!aberto || !periodos) return undefined;
    let valida = true;
    Promise.all(periodos.split(",").map((p) => { const [de, ate] = p.split("|"); return getEventsOnPeriod(de, ate); }))
      .then((r) => { if (valida) { setExistentes([...new Map(r.flat().map((e) => [e.editionId, e])).values()]); setSemLista(false); } })
      // A lista anterior fica: apagar levaria junto, sem aviso, a coligação já marcada.
      .catch(() => { if (valida) setSemLista(true); });
    return () => { valida = false; };
  }, [aberto, periodos]);

  const grupos = rascunhos.length ? nosMesmosDias(existentes, rascunhos) : [];
  // Marcação de quem saiu da lista (mudaram as datas) não pode ir escondida no lançamento.
  const visiveis = new Set(grupos.flat().map((e) => e.editionId));
  const marcadas = juntarCom.filter((id) => visiveis.has(id));

  const mudarUm = (chave: number, muda: (r: Rascunho) => Partial<Rascunho>) =>
    setRascunhos((lista) => lista.map((r) => (r.chave === chave ? { ...r, ...muda(r) } : r)));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const falta = pendencia(rascunhos, marcadas);
    if (falta) return setErro(falta);
    setSalvando(true);
    setErro(null);
    try {
      await launchEvents(montarLancamento(rascunhos, marcadas));
      onCriada();
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível lançar.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={aberto} onOpenChange={(o) => { if (!o) onFechar(); }} size="lg" title="Lançar evento da circular"
      description="Um ou vários eventos, com as datas da circular. Os dias são criados sozinhos.">
      <form className="evt-form" onSubmit={salvar}>
        {rascunhos.map((r, i) => (
          <CartaoDoEvento key={r.chave} rascunho={r} indice={i} total={rascunhos.length} inicioEfetivo={datasDe(r, rascunhos[0]).inicio}
            onMudar={(muda) => mudarUm(r.chave, muda)}
            onRemover={() => setRascunhos((lista) => semOEvento(lista, r.chave))} />
        ))}

        {rascunhos.length < MAXIMO_POR_LANCAMENTO && (
          <Button variant="secondary" size="sm" leadingIcon={<Plus size={15} />}
            onClick={() => setRascunhos((lista) => [...lista, { ...novoRascunho(proxima.current++, lista[0].inicio), fim: lista[0].fim }])}>
            Adicionar outro evento
          </Button>
        )}

        <NoMesmoPeriodo rascunhos={rascunhos} grupos={grupos} juntarCom={marcadas} podeJuntar={podeEditar}
          onMarcarNovo={(chave, junto) => mudarUm(chave, () => ({ junto }))}
          onMarcarGrupo={(ids, junto) => setJuntarCom((atual) => (junto ? [...new Set([...atual, ...ids])] : atual.filter((id) => !ids.includes(id))))} />

        {semLista && <Alert tone="warning">Não deu para ver quem já está nesses dias. A coligação também pode ser marcada depois, na ficha do evento.</Alert>}
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="evt-form-acoes">
          <Button variant="secondary" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" disabled={salvando}>
            {salvando ? "Lançando…" : rascunhos.length > 1 ? `Lançar ${rascunhos.length} eventos` : "Lançar"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
