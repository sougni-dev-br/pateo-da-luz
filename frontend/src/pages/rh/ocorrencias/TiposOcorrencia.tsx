// Tipos de ocorrência e os pontos padrão (só quem tem "Administrar" do módulo).
// Mudar os pontos vale para as próximas; as já lançadas guardam os pontos delas.
import { useState, type FormEvent } from "react";
import type { TipoOcorrencia } from "../../../api/client";
import { Button, Switch, TextField } from "../../../design-system";
import { lerPontos, pontosParaCampo } from "./ocorrenciasTela";

type Props = {
  tipos: TipoOcorrencia[];
  ocupado: boolean;
  onCriar: (dados: { nome: string; pontos: number }) => Promise<boolean>;
  onSalvar: (id: string, dados: { nome: string; pontos: number; ativo: boolean }) => Promise<boolean>;
};

function LinhaTipo({ tipo, ocupado, onSalvar }: { tipo: TipoOcorrencia; ocupado: boolean; onSalvar: Props["onSalvar"] }) {
  const [nome, setNome] = useState(tipo.nome);
  const [pontos, setPontos] = useState(pontosParaCampo(tipo.pontos));
  const valor = lerPontos(pontos);
  const mudou = nome.trim() !== tipo.nome || valor !== tipo.pontos;
  const valido = nome.trim().length >= 2 && valor != null;
  return (
    <li className={`oc-tipo${tipo.ativo ? "" : " oc-tipo--inativo"}`}>
      <TextField aria-label="Nome do tipo" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} containerClassName="oc-tipo-nome" />
      <TextField aria-label={`Pontos de ${tipo.nome}`} inputMode="decimal" value={pontos} aria-invalid={valor == null}
        onChange={(e) => setPontos(e.target.value)} containerClassName="oc-tipo-pontos" />
      <span className="oc-tipo-ativo">
        <Switch checked={tipo.ativo} disabled={ocupado} label={`${tipo.nome} ativo`}
          onChange={(ativo) => void onSalvar(tipo.id, { nome: tipo.nome, pontos: tipo.pontos, ativo })} />
        <span aria-hidden="true">{tipo.ativo ? "Ativo" : "Desativado"}</span>
      </span>
      {mudou && <Button size="sm" disabled={ocupado || !valido} onClick={() => void onSalvar(tipo.id, { nome: nome.trim(), pontos: valor ?? tipo.pontos, ativo: tipo.ativo })}>Salvar</Button>}
    </li>
  );
}

export function TiposOcorrencia({ tipos, ocupado, onCriar, onSalvar }: Props) {
  const [nome, setNome] = useState("");
  const [pontos, setPontos] = useState("");

  const valor = lerPontos(pontos);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    if (valor == null || nome.trim().length < 2) return;
    if (await onCriar({ nome: nome.trim(), pontos: valor })) { setNome(""); setPontos(""); }
  };

  return (
    <div className="oc-tipos">
      {tipos.length > 0 && (
        <ul className="oc-tipos-lista">
          {tipos.map((t) => <LinhaTipo key={`${t.id}-${t.nome}-${t.pontos}`} tipo={t} ocupado={ocupado} onSalvar={onSalvar} />)}
        </ul>
      )}
      <form className="oc-tipo oc-tipo--novo" onSubmit={(e) => void criar(e)} aria-label="Novo tipo de ocorrência" noValidate>
        <TextField label="Novo tipo" value={nome} maxLength={80} placeholder="Ex.: Atraso" onChange={(e) => setNome(e.target.value)} containerClassName="oc-tipo-nome" />
        <TextField label="Pontos" inputMode="decimal" value={pontos} placeholder="Ex.: 0,5" hint="Aceita fração"
          onChange={(e) => setPontos(e.target.value)} containerClassName="oc-tipo-pontos" />
        <Button type="submit" size="sm" disabled={ocupado || nome.trim().length < 2 || valor == null}>Adicionar tipo</Button>
      </form>
    </div>
  );
}
