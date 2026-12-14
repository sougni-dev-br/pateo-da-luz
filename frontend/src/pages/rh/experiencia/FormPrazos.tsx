import { useState } from "react";
import type { PrazosExperiencia } from "../../../api/experiencia";
import { Button } from "../../../design-system";

type Props = {
  inicial: PrazosExperiencia;
  ocupado: boolean;
  onSalvar: (dados: PrazosExperiencia) => void | Promise<void>;
  /** Teste sem registro não tem prorrogação. */
  semProrrogacao?: boolean;
};

export function FormPrazos({ inicial, ocupado, onSalvar, semProrrogacao }: Props) {
  const [form, setForm] = useState<PrazosExperiencia>({
    inicio: inicial.inicio, dias1: inicial.dias1, dias2: semProrrogacao ? 0 : inicial.dias2, dispensado: inicial.dispensado, observacao: inicial.observacao,
  });
  const erro = form.dias1 + form.dias2 > 90 ? "A experiência não pode passar de 90 dias no total." : form.dias1 < 1 ? "Informe o primeiro período." : null;

  return (
    <form className="ex-prazos" onSubmit={(e) => { e.preventDefault(); if (!erro && form.inicio) void onSalvar(form); }}>
      <label className="ex-campo">
        <span>Início no contrato</span>
        <input type="date" required value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} />
      </label>
      <label className="ex-campo">
        <span>Primeiro período (dias)</span>
        <input type="number" min={1} max={90} required value={form.dias1} onChange={(e) => setForm({ ...form, dias1: Number(e.target.value) })} />
      </label>
      {!semProrrogacao && (
        <label className="ex-campo">
          <span>Prorrogação (dias)</span>
          <input type="number" min={0} max={89} required value={form.dias2} onChange={(e) => setForm({ ...form, dias2: Number(e.target.value) })} />
        </label>
      )}
      <label className="ex-marcar">
        <input type="checkbox" checked={form.dispensado} onChange={(e) => setForm({ ...form, dispensado: e.target.checked })} />
        <span>Não está em experiência (já é da casa)</span>
      </label>
      {erro && <p className="ex-erro" role="alert">{erro}</p>}
      <Button type="submit" disabled={ocupado || Boolean(erro) || !form.inicio}>Salvar prazos</Button>
    </form>
  );
}
