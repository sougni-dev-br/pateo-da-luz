import { Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { pdvFiscal, type Credenciadora, type Maquininha } from "../../../api/pdvFiscal";
import { Alert, Button, EmptyState, Select, Switch, TextField } from "../../../design-system";
import { useAcao } from "../useAcao";

type Props = { lista: Maquininha[]; credenciadoras: Credenciadora[]; podeAdministrar: boolean; aoSalvar: () => void };

/** Cada aparelho de cartão da casa. O pagamento grava em qual passou, para conferir com o extrato de cada um. */
export function Maquininhas({ lista, credenciadoras, podeAdministrar, aoSalvar }: Props) {
  const [editando, setEditando] = useState<Maquininha | "nova" | null>(null);
  const credenciadoraDe = (m: Maquininha) => credenciadoras.find((c) => c.id === m.credenciadoraId);
  const podeCriar = podeAdministrar && credenciadoras.length > 0;
  return (
    <section className="pdv-cad" aria-labelledby="fiscal-maquininhas">
      <div className="pdv-cad-topo">
        <h2 id="fiscal-maquininhas">Maquininhas</h2>
        {podeCriar && <Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={() => setEditando("nova")}>Nova maquininha</Button>}
      </div>
      <p className="pdv-muted">Com mais de uma em uso, o caixa diz em qual o cartão passou.</p>
      {editando && (
        <FormMaquininha key={editando === "nova" ? "nova" : editando.id} registro={editando === "nova" ? null : editando}
          credenciadoras={credenciadoras} aoFechar={() => setEditando(null)} aoSalvar={() => { setEditando(null); aoSalvar(); }} />
      )}
      {lista.length === 0
        ? <EmptyState title="Nenhuma maquininha" description={credenciadoras.length ? "Cadastre cada aparelho do salão." : "Cadastre antes a credenciadora."} />
        : (
          <ul className="pdv-cad-lista">
            {lista.map((m) => (
              <li key={m.id} className={m.ativo ? "" : "pdv-inativo"}>
                <div><strong>{m.nome}</strong><small>{credenciadoraDe(m)?.nome}{credenciadoraDe(m)?.ativo === false ? " · credenciadora inativa" : ""}{m.ativo ? "" : " · inativa"}</small></div>
                {podeAdministrar && <button type="button" className="pdv-icone" aria-label={`Editar ${m.nome}`} onClick={() => setEditando(m)}><Pencil size={15} aria-hidden /></button>}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

type FormProps = { registro: Maquininha | null; credenciadoras: Credenciadora[]; aoFechar: () => void; aoSalvar: () => void };

function FormMaquininha({ registro, credenciadoras, aoFechar, aoSalvar }: FormProps) {
  const [f, setF] = useState({
    nome: registro?.nome ?? "", credenciadoraId: registro?.credenciadoraId ?? credenciadoras[0]?.id ?? "", ativo: registro?.ativo ?? true,
  });
  const { ocupado, erro, rodar } = useAcao();
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (await rodar(() => pdvFiscal.salvarMaquininha(registro?.id ?? null, f))) aoSalvar();
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={(e) => void salvar(e)} aria-label={registro ? `Editar ${registro.nome}` : "Nova maquininha"}>
      <h3>{registro ? registro.nome : "Nova maquininha"}</h3>
      <div className="pdv-linha-campos">
        <TextField label="Nome do aparelho" maxLength={40} value={f.nome} placeholder="Ex.: Salão" onChange={(e) => setF({ ...f, nome: e.target.value })} />
        <Select label="Credenciadora" value={f.credenciadoraId} onChange={(e) => setF({ ...f, credenciadoraId: e.target.value })}
          options={credenciadoras.map((c) => ({ value: c.id, label: c.nome }))} />
      </div>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.ativo} onChange={(v) => setF({ ...f, ativo: v })} label="Em uso" /> <span>Em uso</span></label>
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoFechar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}
