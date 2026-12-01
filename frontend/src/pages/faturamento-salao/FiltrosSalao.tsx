import { Card, Select, Switch, TextField } from "../../design-system";
import { DIAS, PRESETS, TURNOS, intervaloDoPreset, isoDay, type Filtro, type Preset, type Turno } from "./logica";

type Props = {
  filtro: Filtro;
  now: Date;
  onChange: (filtro: Filtro) => void;
};

/** Barra de filtros no padrão de Faturamento e Análise do Salão: campos do design system dentro de um Card. */
export function FiltrosSalao({ filtro, now, onChange }: Props) {
  function escolherPreset(preset: Preset) {
    onChange({ ...filtro, preset, ...intervaloDoPreset(preset, now, filtro) });
  }

  function editarData(campo: "dateStart" | "dateEnd", valor: string) {
    if (!valor) return;
    onChange({ ...filtro, preset: "custom", [campo]: valor });
  }

  return (
    <Card>
      <div className="fatsalao-filtros">
        <Select label="Período" value={filtro.preset} options={PRESETS} onChange={(e) => escolherPreset(e.target.value as Preset)} />
        {filtro.preset === "custom" && (
          <>
            <TextField label="De" type="date" value={filtro.dateStart} max={filtro.dateEnd} onChange={(e) => editarData("dateStart", e.target.value)} />
            <TextField label="Até" type="date" value={filtro.dateEnd} min={filtro.dateStart} max={isoDay(now)} onChange={(e) => editarData("dateEnd", e.target.value)} />
          </>
        )}
        <Select label="Dias da semana" value={filtro.dias} options={DIAS} onChange={(e) => onChange({ ...filtro, dias: e.target.value })} />
        <Select label="Turno" value={filtro.turno} options={TURNOS} onChange={(e) => onChange({ ...filtro, turno: e.target.value as Turno })} />
        <label className="fatsalao-comparar">
          <Switch checked={filtro.comparar} onChange={(comparar) => onChange({ ...filtro, comparar })} />
          Comparar com o mês anterior
        </label>
      </div>
    </Card>
  );
}
