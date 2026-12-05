// Programação do dia do evento: hora e o que acontece.
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { salvarProgramacao, type FichaDoEvento, type Momento } from "../../../api/reservationEvents";
import { Button, IconButton, TextField } from "../../../design-system";
import { useGravacao } from "../useGravacao";
import { RodapeDaEdicao, useRascunho, type ControleDaSecao } from "./edicao";

type Props = { ficha: FichaDoEvento; podeEditar: boolean; aviso: string | null; controle: ControleDaSecao };

export function ProgramacaoDoEvento({ ficha, podeEditar, aviso, controle }: Props) {
  const evento = ficha.event!;
  return (
    <section className="rs-secao" aria-labelledby="ev-programacao-titulo">
      <div className="rs-secao-topo">
        <h3 id="ev-programacao-titulo">Programação</h3>
        {podeEditar && !controle.aberta && (
          <Button variant="secondary" size="sm" leadingIcon={<Pencil size={16} aria-hidden="true" />} disabled={controle.bloqueada} onClick={controle.onAbrir}>
            Editar programação
          </Button>
        )}
      </div>
      {aviso && <p className="rs-achado" role="status">{aviso}</p>}
      {controle.aberta ? <Editar ficha={ficha} controle={controle} /> : <Leitura momentos={evento.schedule} />}
    </section>
  );
}

function Leitura({ momentos }: { momentos: Momento[] }) {
  if (momentos.length === 0) return <p className="rs-vazio">Nenhum momento programado.</p>;
  return (
    <ol className="ev-linhas">
      {momentos.map((m, n) => (
        <li key={`${m.time}-${n}`} className="ev-linha"><span className="rs-hora">{m.time}</span><span className="ev-linha-texto">{m.label}</span></li>
      ))}
    </ol>
  );
}

type Linha = Momento & { chave: string };

let sequencia = 0;
const linha = (m: Momento): Linha => ({ ...m, chave: `m${(sequencia += 1)}` });

function oQueFalta(linhas: Linha[]) {
  for (const [n, l] of linhas.entries()) {
    if (!l.time) return `Momento ${n + 1}: informe a hora.`;
    if (!l.label.trim()) return `Momento ${n + 1}: descreva o que acontece.`;
  }
  return null;
}

function Editar({ ficha, controle }: { ficha: FichaDoEvento; controle: ControleDaSecao }) {
  const evento = ficha.event!;
  const [versao] = useState(evento.updatedAt);
  const { rascunho: linhas, setRascunho, pendente } = useRascunho(() => evento.schedule.map(linha), controle.onPendente);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const aplicar = (mudanca: (atual: Linha[]) => Linha[]) => {
    setRascunho(mudanca);
    setFalha(null);
  };
  const mudar = (chave: string, parte: Partial<Momento>) => aplicar((atual) => atual.map((l) => (l.chave === chave ? { ...l, ...parte } : l)));
  const salvar = () => {
    const falta = oQueFalta(linhas);
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    const items = linhas.map((l) => ({ time: l.time, label: l.label.trim() }));
    void gravar(
      () => salvarProgramacao(ficha.reservation.id, { updatedAt: versao, items }),
      (nova) => controle.onSalvou(nova, "Programação salva."),
    );
  };
  return (
    <fieldset className="rs-campos" disabled={gravando}>
      <ol className="rs-linhas" aria-label="Momentos">
        {linhas.map((l, n) => (
          <li key={l.chave} className="ev-momento">
            <TextField label={`Hora do momento ${n + 1}`} type="time" value={l.time} onChange={(e) => mudar(l.chave, { time: e.target.value })} />
            <TextField label={`O que acontece no momento ${n + 1}`} maxLength={120} value={l.label} onChange={(e) => mudar(l.chave, { label: e.target.value })} />
            <IconButton variant="danger" label={`Remover momento ${n + 1}`} icon={<Trash2 size={18} aria-hidden="true" />}
              onClick={() => aplicar((atual) => atual.filter((x) => x.chave !== l.chave))} />
          </li>
        ))}
      </ol>
      <div className="rs-botoes">
        <Button variant="secondary" leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={() => aplicar((atual) => [...atual, linha({ time: "", label: "" })])}>
          Adicionar momento
        </Button>
      </div>
      <RodapeDaEdicao falha={falha} gravando={gravando} pendente={pendente} salvar="Salvar programação" onSalvar={salvar}
        onFechar={controle.onFechar} onRecarregar={controle.onRecarregar} />
    </fieldset>
  );
}
