import { Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { getCalendarGroups, getCalendarPeople, saveCalendarGroup, type CalendarGroup, type CalendarGroupInput } from "../../../api/client";
import { Alert, Button, IconButton, Switch, TextField } from "../../../design-system";
import { useDialogoAcessivel } from "../../planejamento/useDialogoAcessivel";
import { quantidade } from "../logica";
import { SeletorDeMarcas } from "../SeletorDeMarcas";
import type { Saida } from "../useRetidoAoVoltar";
import { DialogoDoCadastro } from "./DialogoDoCadastro";
import { useLista } from "./useLista";

const novo: CalendarGroupInput = { name: "", isActive: true, userIds: [] };
const buscar = () => getCalendarGroups().then((r) => r.grupos);
const buscarPessoas = () => getCalendarPeople().then((r) => r.pessoas);

function Membros({ marcados, aoMudar }: { marcados: string[]; aoMudar: (ids: string[]) => void }) {
  const { itens, falha, recarregar } = useLista(buscarPessoas);
  if (falha) return <Alert tone="error" role="alert">{falha} <Button type="button" variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>;
  if (!itens) return <p className="cal-carregando" role="status">Carregando as pessoas…</p>;
  const conhecidas = new Set(itens.map((p) => p.id));
  const desativados = marcados.filter((id) => !conhecidas.has(id)).map((id) => ({ id, nome: "Usuário desativado" }));
  return <SeletorDeMarcas legenda="Pessoas" vazio="Não há usuários ativos." opcoes={[...itens.map((p) => ({ id: p.id, nome: p.name })), ...desativados]} marcados={marcados} aoMudar={aoMudar} />;
}

export function Grupos({ saida }: { saida: Saida }) {
  const { itens, falha, recarregar } = useLista(buscar);
  const [aberto, setAberto] = useState<{ id?: string; valor: CalendarGroupInput; sujo?: boolean } | null>(null);
  useDialogoAcessivel(aberto !== null);
  const editar = ({ id, ...valor }: CalendarGroup) => setAberto({ id, valor });
  const mudar = (campos: Partial<CalendarGroupInput>) => setAberto((a) => a && { ...a, sujo: true, valor: { ...a.valor, ...campos } });
  const v = aberto?.valor;
  return (
    <section aria-label="Grupos">
      <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => setAberto({ valor: novo })}>Novo grupo</Button>
      <p className="cal-nota cal-explica">Quem entra num grupo passa a ver também as anotações antigas dele. Grupo inativo deixa de dar acesso.</p>
      {falha && <Alert tone="error" role="alert">{falha} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {!itens && !falha && <p className="cal-carregando" role="status">Carregando…</p>}
      {itens?.length === 0 && <p className="cal-nota">Nenhum grupo ainda.</p>}
      <ul className="cal-cadastro">
        {itens?.map((g) => (
          <li key={g.id} className={g.isActive ? undefined : "cal-inativo"}>
            <span><strong>{g.name}</strong><small>{[g.userIds.length ? quantidade(g.userIds.length, "pessoa", "pessoas") : "Sem pessoas", g.isActive ? null : "Inativo"].filter(Boolean).join(" · ")}</small></span>
            <IconButton label={`Editar ${g.name}`} icon={<Pencil size={16} />} onClick={() => editar(g)} />
          </li>
        ))}
      </ul>
      {aberto && v && (
        <DialogoDoCadastro saida={saida} sujo={aberto.sujo === true} titulo={aberto.id ? "Editar grupo" : "Novo grupo"} gravar={() => saveCalendarGroup(v, aberto.id)}
          aoGravar={() => { setAberto(null); recarregar(); }} aoFechar={() => setAberto(null)}>
          <TextField label="Nome" value={v.name} maxLength={60} onChange={(e) => mudar({ name: e.target.value })} />
          <Membros marcados={v.userIds} aoMudar={(userIds) => mudar({ userIds })} />
          <label className="cal-chave"><Switch checked={v.isActive} label="Ativo" onChange={(isActive) => mudar({ isActive })} /> Ativo</label>
        </DialogoDoCadastro>
      )}
    </section>
  );
}
