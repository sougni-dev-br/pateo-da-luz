import type { MotivoPadrao } from "../../api/pdv";
import { TextField } from "../../design-system";

export type MotivoEscolhido = { motivoId: string; complemento: string };
export const SEM_MOTIVO: MotivoEscolhido = { motivoId: "", complemento: "" };

/** Com motivos cadastrados, escolher um basta (o complemento é opcional); sem nenhum, vale o texto de 3+ letras. */
export const motivoCompleto = (motivos: MotivoPadrao[], escolhido: MotivoEscolhido) =>
  (motivos.length > 0 ? motivos.some((m) => m.id === escolhido.motivoId) : escolhido.complemento.trim().length >= 3);

type Props = { motivos: MotivoPadrao[]; escolhido: MotivoEscolhido; aoMudar: (escolhido: MotivoEscolhido) => void; nome: string; exemplo?: string };

export function EscolhaDeMotivo({ motivos, escolhido, aoMudar, nome, exemplo }: Props) {
  return (
    <>
      {motivos.length > 0 && (
        <fieldset className="pdv-segmentos">
          <legend>Motivo</legend>
          {motivos.map((m) => (
            <label key={m.id} className={escolhido.motivoId === m.id ? "ativo" : ""}>
              <input type="radio" name={nome} checked={escolhido.motivoId === m.id} onChange={() => aoMudar({ ...escolhido, motivoId: m.id })} /> {m.nome}
            </label>
          ))}
        </fieldset>
      )}
      <TextField label={motivos.length > 0 ? "Complemento (opcional)" : "Motivo"} value={escolhido.complemento} maxLength={130} placeholder={exemplo}
        onChange={(e) => aoMudar({ ...escolhido, complemento: e.target.value })} />
    </>
  );
}
