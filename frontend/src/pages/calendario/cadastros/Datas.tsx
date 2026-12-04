import { Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { getCalendarDates, saveCalendarDate, type CalendarDateInput, type CalendarDateRule, type CalendarDateRuleKind, type CalendarDateScope } from "../../../api/client";
import { Alert, Button, IconButton, Select, Switch, TextField } from "../../../design-system";
import { CampoNumero } from "./CampoNumero";
import { useDialogoAcessivel } from "../../planejamento/useDialogoAcessivel";
import type { Saida } from "../useRetidoAoVoltar";
import { DialogoDoCadastro } from "./DialogoDoCadastro";
import { descricaoDaRegra, ESCOPOS, MESES, REGRAS, regraNova, SEMANA } from "./regras";
import { useLista } from "./useLista";

const buscar = () => getCalendarDates().then((r) => r.regras);
const numero = (texto: string) => (texto === "" ? null : Number(texto));

export function Datas({ saida }: { saida: Saida }) {
  const { itens, falha, recarregar } = useLista(buscar);
  const [aberta, setAberta] = useState<{ id?: string; valor: CalendarDateInput; sujo?: boolean } | null>(null);
  useDialogoAcessivel(aberta !== null);
  const editar = ({ id, ...valor }: CalendarDateRule) => setAberta({ id, valor });
  const mudar = (campos: Partial<CalendarDateInput>) => setAberta((a) => a && { ...a, sujo: true, valor: { ...a.valor, ...campos } });
  const v = aberta?.valor;
  return (
    <section aria-label="Datas comemorativas">
      <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => setAberta({ valor: regraNova })}>Nova data</Button>
      <p className="cal-nota">Os feriados legais usados pela folha não são editados aqui.</p>
      {falha && <Alert tone="error" role="alert">{falha} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {!itens && !falha && <p className="cal-carregando" role="status">Carregando…</p>}
      <ul className="cal-cadastro">
        {itens?.map((r) => (
          <li key={r.id} className={r.isActive ? undefined : "cal-inativo"}>
            <span>
              <strong>{r.name}</strong>
              <small>{descricaoDaRegra(r)}</small>
              <small>{[r.isHoliday ? "Feriado" : null, r.highDemand ? "Alta demanda" : null, r.isActive ? null : "Inativa"].filter(Boolean).join(" · ")}</small>
            </span>
            <IconButton label={`Editar ${r.name}`} icon={<Pencil size={16} />} onClick={() => editar(r)} />
          </li>
        ))}
      </ul>
      {aberta && v && (
        <DialogoDoCadastro saida={saida} sujo={aberta.sujo === true} titulo={aberta.id ? "Editar data" : "Nova data"} gravar={() => saveCalendarDate(v, aberta.id)}
          aoGravar={() => { setAberta(null); recarregar(); }} aoFechar={() => setAberta(null)}>
          <TextField label="Nome" value={v.name} maxLength={80} onChange={(e) => mudar({ name: e.target.value })} />
          <div className="cal-linha">
            <Select label="Tipo" value={v.scope} options={ESCOPOS} onChange={(e) => mudar({ scope: e.target.value as CalendarDateScope })} />
            <Select label="Regra" value={v.rule} options={REGRAS} onChange={(e) => mudar({ rule: e.target.value as CalendarDateRuleKind })} />
          </div>
          <CamposDaRegra valor={v} mudar={mudar} />
          <label className="cal-chave"><Switch checked={v.isHoliday} label="Feriado" onChange={(isHoliday) => mudar({ isHoliday })} /> Feriado</label>
          <label className="cal-chave"><Switch checked={v.highDemand} label="Alta demanda" onChange={(highDemand) => mudar({ highDemand })} /> Alta demanda</label>
          <label className="cal-chave"><Switch checked={v.isActive} label="Ativa" onChange={(isActive) => mudar({ isActive })} /> Ativa</label>
        </DialogoDoCadastro>
      )}
    </section>
  );
}

function CamposDaRegra({ valor: v, mudar }: { valor: CalendarDateInput; mudar: (campos: Partial<CalendarDateInput>) => void }) {
  const mes = (
    <Select label="Mês" placeholder="Escolha…" value={v.month?.toString() ?? ""} options={MESES.map((m, i) => ({ value: String(i + 1), label: m }))}
      onChange={(e) => mudar({ month: numero(e.target.value) })} />
  );
  const deslocamento = (
    <CampoNumero label="Deslocamento em dias" min={-120} max={120} valor={v.offsetDays} hint="Negativo conta para antes."
      aoMudar={(offsetDays) => mudar({ offsetDays })} />
  );
  if (v.rule === "FIXA") {
    return <div className="cal-linha"><TextField label="Dia" type="number" min={1} max={31} value={v.day ?? ""} onChange={(e) => mudar({ day: numero(e.target.value) })} />{mes}</div>;
  }
  if (v.rule === "UNICA") return <TextField label="Data" type="date" value={v.date ?? ""} onChange={(e) => mudar({ date: e.target.value || null })} />;
  if (v.rule === "PASCOA") return deslocamento;
  return (
    <>
      <div className="cal-linha">
        <Select label="Qual no mês" placeholder="Escolha…" value={v.nth?.toString() ?? ""} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n}º` }))}
          onChange={(e) => mudar({ nth: numero(e.target.value) })} />
        <Select label="Dia da semana" placeholder="Escolha…" value={v.weekday?.toString() ?? ""} options={SEMANA.map((d, i) => ({ value: String(i), label: d }))}
          onChange={(e) => mudar({ weekday: numero(e.target.value) })} />
      </div>
      <div className="cal-linha">{mes}{deslocamento}</div>
    </>
  );
}
