import { Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { pdvFiscal, type Credenciadora } from "../../../api/pdvFiscal";
import { Alert, Button, EmptyState, Switch, TextField } from "../../../design-system";
import { useAcao } from "../useAcao";
import { cnpjLegivel } from "./EmitenteECertificado";

type Props = { lista: Credenciadora[]; podeAdministrar: boolean; aoSalvar: () => void };

/** Quem processa o cartão (a "maquininha"). A NFC-e leva o CNPJ da credenciadora de cada pagamento em cartão. */
export function Credenciadoras({ lista, podeAdministrar, aoSalvar }: Props) {
  const [editando, setEditando] = useState<Credenciadora | "nova" | null>(null);
  return (
    <section className="pdv-cad" aria-labelledby="fiscal-credenciadoras">
      <div className="pdv-cad-topo">
        <h2 id="fiscal-credenciadoras">Credenciadoras de cartão</h2>
        {podeAdministrar && <Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={() => setEditando("nova")}>Nova</Button>}
      </div>
      <p className="pdv-muted">A nota leva o CNPJ da credenciadora da maquininha usada; sem maquininha, vale a padrão.</p>
      {editando && (
        <FormCredenciadora key={editando === "nova" ? "nova" : editando.id} registro={editando === "nova" ? null : editando}
          aoFechar={() => setEditando(null)} aoSalvar={() => { setEditando(null); aoSalvar(); }} />
      )}
      {lista.length === 0
        ? <EmptyState title="Nenhuma credenciadora" description={podeAdministrar ? "Cadastre a da maquininha que o salão usa." : "Peça a quem administra o fiscal do PDV."} />
        : (
          <ul className="pdv-cad-lista">
            {lista.map((c) => (
              <li key={c.id} className={c.ativo ? "" : "pdv-inativo"}>
                <div><strong>{c.nome}{c.padrao ? " · padrão" : ""}</strong><small>CNPJ {cnpjLegivel(c.cnpj)}{c.ativo ? "" : " · inativa"}</small></div>
                {podeAdministrar && <button type="button" className="pdv-icone" aria-label={`Editar ${c.nome}`} onClick={() => setEditando(c)}><Pencil size={15} aria-hidden /></button>}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

function FormCredenciadora({ registro, aoFechar, aoSalvar }: { registro: Credenciadora | null; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ nome: registro?.nome ?? "", cnpj: registro?.cnpj ?? "", padrao: registro?.padrao ?? false, ativo: registro?.ativo ?? true });
  const { ocupado, erro, rodar } = useAcao();
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (await rodar(() => pdvFiscal.salvarCredenciadora(registro?.id ?? null, f))) aoSalvar();
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={(e) => void salvar(e)} aria-label={registro ? `Editar ${registro.nome}` : "Nova credenciadora"}>
      <h3>{registro ? registro.nome : "Nova credenciadora"}</h3>
      <div className="pdv-linha-campos">
        <TextField label="Nome" maxLength={60} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
        <TextField label="CNPJ" inputMode="numeric" value={f.cnpj} onChange={(e) => setF({ ...f, cnpj: e.target.value })} />
      </div>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.padrao} onChange={(v) => setF({ ...f, padrao: v })} label="Padrão" /> <span>Padrão (usada quando o caixa não escolhe)</span></label>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.ativo} onChange={(v) => setF({ ...f, ativo: v })} label="Ativa" /> <span>Ativa</span></label>
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoFechar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}
