// Lista do ciclo: quem, quando, o quê e quantos pontos. Cancelar pede motivo (não apaga).
import { useState } from "react";
import type { FuncionarioOcorrencia, Ocorrencia } from "../../../api/client";
import { Button, TextField } from "../../../design-system";
import { diaBr, pontosTexto } from "./ocorrenciasTela";

type Props = {
  ocorrencias: Ocorrencia[];
  funcionarios: Map<string, FuncionarioOcorrencia>;
  podeEditar: boolean;
  podeCancelar: boolean;
  ocupado: boolean;
  onCorrigir: (o: Ocorrencia) => void;
  onCancelar: (o: Ocorrencia, motivo: string) => Promise<boolean>;
};

export function ListaOcorrencias({ ocorrencias, funcionarios, podeEditar, podeCancelar, ocupado, onCorrigir, onCancelar }: Props) {
  const [cancelando, setCancelando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");

  const confirmar = async (o: Ocorrencia) => {
    if (await onCancelar(o, motivo.trim())) { setCancelando(null); setMotivo(""); }
  };

  return (
    <ul className="oc-lista">
      {ocorrencias.map((o) => {
        const pessoa = funcionarios.get(o.employeeId);
        const cancelada = o.canceladoEm != null;
        return (
          <li key={o.id} className={`oc-item${cancelada ? " oc-item--cancelada" : ""}`}>
            <div className="oc-item-pontos">
              <span aria-hidden="true">{cancelada ? "—" : `−${pontosTexto(o.pontos)}`}</span>
              <span className="oc-sr">{cancelada ? "Cancelada, não desconta" : `Desconta ${pontosTexto(o.pontos)}`}</span>
            </div>
            <div className="oc-item-corpo">
              <p className="oc-item-titulo">
                <strong>{pessoa?.nome ?? "Funcionário"}</strong>
                <span className="oc-chip">{o.tipoNome}</span>
                <span className="oc-sub">{diaBr(o.data)}</span>
              </p>
              <p className="oc-item-texto">{o.descricao}</p>
              {o.motivoPontos && <p className="oc-sub">Padrão do tipo: {pontosTexto(o.pontosDoTipo)} · {o.motivoPontos}</p>}
              <p className="oc-sub">
                Lançada por {o.lancadoPor ?? "—"}
                {o.alteradoEm && ` · corrigida por ${o.alteradoPor ?? "—"}`}
                {cancelada && ` · cancelada por ${o.canceladoPor ?? "—"}: ${o.motivoCancelamento ?? ""}`}
              </p>
              {cancelando === o.id && (
                <div className="oc-cancelar">
                  <TextField label="Motivo do cancelamento" value={motivo} maxLength={300} autoFocus
                    onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: lançada na pessoa errada" containerClassName="oc-cancelar-motivo" />
                  <Button size="sm" variant="danger" disabled={ocupado || motivo.trim().length < 5} onClick={() => void confirmar(o)}>Cancelar ocorrência</Button>
                  <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => { setCancelando(null); setMotivo(""); }}>Voltar</Button>
                </div>
              )}
            </div>
            {!cancelada && cancelando !== o.id && (podeEditar || podeCancelar) && (
              <div className="oc-item-acoes">
                {podeEditar && <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => onCorrigir(o)}>Corrigir</Button>}
                {podeCancelar && <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => { setCancelando(o.id); setMotivo(""); }}>Cancelar</Button>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
