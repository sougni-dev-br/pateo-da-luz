import { Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { getCalendarCategories, saveCalendarCategory, type CalendarCategory, type CalendarCategoryInput, type CalendarEffect } from "../../../api/client";
import { Alert, Button, IconButton, Select, Switch, TextField } from "../../../design-system";
import { CampoNumero } from "./CampoNumero";
import { useDialogoAcessivel } from "../../planejamento/useDialogoAcessivel";
import type { Saida } from "../useRetidoAoVoltar";
import { DialogoDoCadastro } from "./DialogoDoCadastro";
import { EFEITOS } from "./regras";
import { useLista } from "./useLista";

const ICONES = [
  ["bell", "Sino"], ["truck", "Caminhão"], ["wrench", "Ferramenta"], ["sparkles", "Limpeza"], ["users", "Pessoas"], ["graduation-cap", "Formatura"],
  ["door-closed", "Porta fechada"], ["ban", "Proibido"], ["megaphone", "Megafone"], ["tag", "Etiqueta"], ["calendar", "Calendário"],
  ["star", "Estrela"], ["gift", "Presente"], ["utensils", "Talheres"], ["phone", "Telefone"], ["alert-triangle", "Alerta"],
].map(([value, label]) => ({ value, label }));

const nova: CalendarCategoryInput = { name: "", color: "#2F5F98", icon: "bell", effect: "NENHUM", isActive: true, sortOrder: 100 };
const buscar = () => getCalendarCategories().then((r) => r.categorias);

export function Categorias({ saida }: { saida: Saida }) {
  const { itens, falha, recarregar } = useLista(buscar);
  const [aberta, setAberta] = useState<{ id?: string; valor: CalendarCategoryInput; sujo?: boolean } | null>(null);
  useDialogoAcessivel(aberta !== null);
  const editar = ({ id, ...valor }: CalendarCategory) => setAberta({ id, valor });
  const mudar = (campos: Partial<CalendarCategoryInput>) => setAberta((a) => a && { ...a, sujo: true, valor: { ...a.valor, ...campos } });
  const v = aberta?.valor;
  return (
    <section aria-label="Categorias">
      <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => setAberta({ valor: nova })}>Nova categoria</Button>
      {falha && <Alert tone="error" role="alert">{falha} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {!itens && !falha && <p className="cal-carregando" role="status">Carregando…</p>}
      <ul className="cal-cadastro">
        {itens?.map((c) => (
          <li key={c.id} style={{ borderLeftColor: c.color }} className={c.isActive ? undefined : "cal-inativo"}>
            <span><strong>{c.name}</strong><small>{[EFEITOS.find((e) => e.value === c.effect)?.label, c.isActive ? null : "Inativa"].filter(Boolean).join(" · ")}</small></span>
            <IconButton label={`Editar ${c.name}`} icon={<Pencil size={16} />} onClick={() => editar(c)} />
          </li>
        ))}
      </ul>
      {aberta && v && (
        <DialogoDoCadastro saida={saida} sujo={aberta.sujo === true} titulo={aberta.id ? "Editar categoria" : "Nova categoria"} gravar={() => saveCalendarCategory(v, aberta.id)}
          aoGravar={() => { setAberta(null); recarregar(); }} aoFechar={() => setAberta(null)}>
          <TextField label="Nome" value={v.name} maxLength={60} onChange={(e) => mudar({ name: e.target.value })} />
          <div className="cal-linha">
            <TextField label="Cor" type="color" value={v.color} onChange={(e) => mudar({ color: e.target.value })} />
            <Select label="Ícone" value={v.icon} options={ICONES} onChange={(e) => mudar({ icon: e.target.value })} />
          </div>
          <div className="cal-linha">
            <Select label="Efeito no dia" value={v.effect} options={EFEITOS} onChange={(e) => mudar({ effect: e.target.value as CalendarEffect })} />
            <CampoNumero label="Ordem" min={0} max={999} valor={v.sortOrder} aoMudar={(sortOrder) => mudar({ sortOrder })} />
          </div>
          <label className="cal-chave"><Switch checked={v.isActive} label="Ativa" onChange={(isActive) => mudar({ isActive })} /> Ativa</label>
        </DialogoDoCadastro>
      )}
    </section>
  );
}
