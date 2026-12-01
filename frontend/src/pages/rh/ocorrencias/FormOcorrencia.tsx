// Registrar (ou corrigir) uma ocorrência. Os pontos vêm do tipo; mudar pede motivo.
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { CicloOcorrencias, DadosOcorrencia, Ocorrencia } from "../../../api/client";
import { Button, Select, TextField, Textarea } from "../../../design-system";
import { diaBr, lerPontos, pontosParaCampo, pontosTexto } from "./ocorrenciasTela";

type Props = {
  ciclo: CicloOcorrencias;
  dataInicial: string;
  editando: Ocorrencia | null;
  ocupado: boolean;
  onSalvar: (dados: DadosOcorrencia) => Promise<boolean>;
  onCancelarEdicao: () => void;
};

const vazio = (data: string) => ({ employeeId: "", tipoId: "", data, descricao: "", pontos: "", motivoPontos: "" });

export function FormOcorrencia({ ciclo, dataInicial, editando, ocupado, onSalvar, onCancelarEdicao }: Props) {
  const [campos, setCampos] = useState(() => vazio(dataInicial));
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setErro(null);
    setCampos(editando
      ? { employeeId: editando.employeeId, tipoId: editando.tipoId, data: editando.data, descricao: editando.descricao, pontos: pontosParaCampo(editando.pontos), motivoPontos: editando.motivoPontos ?? "" }
      : vazio(dataInicial));
  }, [editando, dataInicial]);

  const tipo = ciclo.tipos.find((t) => t.id === campos.tipoId) ?? null;
  const pessoa = ciclo.funcionarios.find((f) => f.id === campos.employeeId) ?? null;
  // Vazio = pontos do tipo. Texto inválido vira NaN para o envio recusar com a mensagem certa.
  const pontos = campos.pontos.trim() === "" ? tipo?.pontos ?? null : lerPontos(campos.pontos) ?? Number.NaN;
  // Corrigindo sem mudar o tipo, manter os pontos já gravados não pede motivo de novo (o tipo pode ter mudado de valor).
  const mantemGravado = editando != null && tipo?.id === editando.tipoId && pontos === editando.pontos;
  const pontosDiferentes = tipo != null && pontos != null && pontos !== tipo.pontos && !mantemGravado;
  const foraDoCiclo = campos.data !== "" && (campos.data < ciclo.ciclo.inicio || campos.data > ciclo.ciclo.fim);

  const opcoesPessoas = useMemo(() => ciclo.funcionarios
    .filter((f) => f.ativo || f.id === campos.employeeId || (f.saidaEm != null && f.saidaEm >= ciclo.ciclo.inicio))
    .map((f) => ({ value: f.id, label: f.apelido ? `${f.nome} (${f.apelido})` : f.nome })), [ciclo, campos.employeeId]);
  const opcoesTipos = ciclo.tipos
    .filter((t) => t.ativo || t.id === campos.tipoId)
    .map((t) => ({ value: t.id, label: `${t.nome} · −${pontosTexto(t.pontos)}` }));

  const mudar = (campo: keyof typeof campos) => (valor: string) => setCampos((c) => ({ ...c, [campo]: valor }));
  const escolherTipo = (id: string) => setCampos((c) => ({ ...c, tipoId: id, pontos: "", motivoPontos: "" }));

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!campos.employeeId) return setErro("Escolha o funcionário.");
    if (!tipo) return setErro("Escolha o tipo da ocorrência.");
    if (pontos == null || !Number.isFinite(pontos)) return setErro("Pontos inválidos: use um número maior que zero, até 100, com até 2 casas (ex.: 0,5 ou 1,25).");
    if (campos.descricao.trim().length < 3) return setErro("Descreva o que aconteceu.");
    if (pontosDiferentes && campos.motivoPontos.trim().length < 5) return setErro(`O tipo desconta ${pontosTexto(tipo.pontos)}. Explique por que usar ${pontosTexto(pontos)}.`);
    setErro(null);
    const ok = await onSalvar({
      employeeId: campos.employeeId, tipoId: campos.tipoId, data: campos.data, descricao: campos.descricao.trim(),
      pontos, motivoPontos: pontosDiferentes ? campos.motivoPontos.trim() : null,
    });
    if (ok && !editando) setCampos(vazio(campos.data));
  };

  return (
    <form className="oc-form" onSubmit={(e) => void enviar(e)} noValidate aria-label={editando ? "Corrigir ocorrência" : "Registrar ocorrência"}>
      <div className="oc-form-linha">
        <Select label="Funcionário" value={campos.employeeId} onChange={(e) => mudar("employeeId")(e.target.value)}
          placeholder="Escolha…" options={opcoesPessoas} containerClassName="oc-campo-pessoa" />
        <Select label="Tipo" value={campos.tipoId} onChange={(e) => escolherTipo(e.target.value)}
          placeholder={ciclo.tipos.some((t) => t.ativo) ? "Escolha…" : "Nenhum tipo cadastrado"} options={opcoesTipos} containerClassName="oc-campo-tipo" />
        <TextField label="Data" type="date" value={campos.data} min={ciclo.ciclo.inicio} max={ciclo.ciclo.fim < ciclo.hoje ? ciclo.ciclo.fim : ciclo.hoje}
          onChange={(e) => mudar("data")(e.target.value)} containerClassName="oc-campo-data" />
        <TextField label="Pontos" inputMode="decimal" value={campos.pontos}
          placeholder={tipo ? pontosParaCampo(tipo.pontos) : "—"} onChange={(e) => mudar("pontos")(e.target.value)}
          hint={tipo ? `Padrão do tipo: ${pontosTexto(tipo.pontos)}. Pode mudar, inclusive com fração.` : undefined} containerClassName="oc-campo-pontos" />
      </div>
      {pontosDiferentes && (
        <TextField label="Por que pontos diferentes do padrão?" value={campos.motivoPontos} maxLength={300}
          onChange={(e) => mudar("motivoPontos")(e.target.value)} placeholder="Ex.: reincidente na mesma semana" />
      )}
      <Textarea label="O que aconteceu" value={campos.descricao} maxLength={500} rows={2}
        onChange={(e) => mudar("descricao")(e.target.value)} placeholder="Ex.: chegou 25 min atrasado sem avisar" />
      {foraDoCiclo && (
        <p className="oc-aviso">A data {diaBr(campos.data)} é de outro ciclo da gorjeta: a ocorrência vai descontar naquele ciclo e não aparece nesta lista.</p>
      )}
      {pessoa && !pessoa.participaGorjeta && (
        <p className="oc-aviso">{pessoa.nome} não participa da gorjeta: a ocorrência fica registrada, mas não desconta pontos.</p>
      )}
      {erro && <p className="oc-erro" role="alert">{erro}</p>}
      <div className="oc-form-acoes">
        <Button type="submit" disabled={ocupado}>{ocupado ? "Gravando…" : editando ? "Salvar correção" : "Registrar ocorrência"}</Button>
        {editando && <Button type="button" variant="secondary" onClick={onCancelarEdicao} disabled={ocupado}>Desistir da correção</Button>}
      </div>
    </form>
  );
}
