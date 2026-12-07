import { useState, type FormEvent } from "react";

import { TURNOS, salvarRegrasDeReserva, type ConfiguracaoDeReservas, type RegrasDeReserva, type Turno } from "../../api/reservations";
import { Alert, Button, TextField } from "../../design-system";
import { ROTULO_DO_TURNO } from "./formato";
import { mensagemDe } from "./useCarga";

/** Os mesmos padrões do banco, para quando nada foi gravado ainda. */
const PADRAO: RegrasDeReserva = {
  childFreeMaxAge: null, childPaidMaxAge: null, occupancyWarningPct: 80, guestDeadlineAlertDays: 7, installmentAlertDays: 7,
};
const REGRAS: Array<[keyof RegrasDeReserva, string]> = [
  ["occupancyWarningPct", "Aviso de lotação (%)"],
  ["childFreeMaxAge", "Criança isenta até (anos)"],
  ["childPaidMaxAge", "Criança pagante até (anos)"],
  ["guestDeadlineAlertDays", "Avisar prazo de convidados (dias antes)"],
  ["installmentAlertDays", "Avisar parcela a vencer (dias antes)"],
];
const comoTexto = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(v));
const comoNumero = (v: string) => (v.trim() === "" ? null : Number(v));

type CamposDoTurno = { capacidade: string; inicio: string; fim: string };

const inteiroEntre = (v: string, minimo: number, maximo = Number.MAX_SAFE_INTEGER) => {
  const n = Number(v);
  return v.trim() !== "" && Number.isInteger(n) && n >= minimo && n <= maximo;
};
const vazioOu = (v: string, minimo: number) => v.trim() === "" || inteiroEntre(v, minimo);

/** Um número digitado errado chega vazio ao React: sem conferir, apagaria o valor gravado. */
function problemaNas(formulario: HTMLFormElement, turnos: Record<Turno, CamposDoTurno>, regras: Record<keyof RegrasDeReserva, string>) {
  const campos = Array.from(formulario.querySelectorAll("input"));
  if (campos.some((c) => c.validity.badInput)) return "Há um campo com valor inválido. Corrija antes de salvar.";
  if (TURNOS.some((t) => !vazioOu(turnos[t].capacidade, 1))) return "A capacidade é um número inteiro maior que zero, ou fica em branco.";
  if (!inteiroEntre(regras.occupancyWarningPct, 1, 100)) return "Informe o aviso de lotação, de 1 a 100%.";
  if (!inteiroEntre(regras.guestDeadlineAlertDays, 0) || !inteiroEntre(regras.installmentAlertDays, 0)) {
    return "Informe com quantos dias de antecedência avisar.";
  }
  if (!vazioOu(regras.childFreeMaxAge, 0) || !vazioOu(regras.childPaidMaxAge, 0)) return "As idades são números inteiros, ou ficam em branco.";
  return null;
}

export function RegrasDosTurnos({ configuracao, onGravou }: { configuracao: ConfiguracaoDeReservas; onGravou: () => void }) {
  const [turnos, setTurnos] = useState(() => Object.fromEntries(TURNOS.map((t) => {
    const atual = configuracao.shifts.find((s) => s.shift === t);
    return [t, { capacidade: comoTexto(atual?.capacity), inicio: atual?.startTime ?? "", fim: atual?.endTime ?? "" }];
  })) as Record<Turno, CamposDoTurno>);
  const [regras, setRegras] = useState(() => Object.fromEntries(
    REGRAS.map(([campo]) => [campo, comoTexto({ ...PADRAO, ...configuracao.settings }[campo])]),
  ) as Record<keyof RegrasDeReserva, string>);
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<{ erro: boolean; texto: string } | null>(null);

  const mudarTurno = (t: Turno, parte: Partial<CamposDoTurno>) => {
    setTurnos((atual) => ({ ...atual, [t]: { ...atual[t], ...parte } }));
    setResultado(null);
  };

  const salvar = async (evento: FormEvent) => {
    evento.preventDefault();
    const problema = problemaNas(evento.currentTarget as HTMLFormElement, turnos, regras);
    if (problema) {
      setResultado({ erro: true, texto: problema });
      return;
    }
    setSalvando(true);
    setResultado(null);
    try {
      await salvarRegrasDeReserva({
        childFreeMaxAge: comoNumero(regras.childFreeMaxAge),
        childPaidMaxAge: comoNumero(regras.childPaidMaxAge),
        occupancyWarningPct: Number(regras.occupancyWarningPct),
        guestDeadlineAlertDays: Number(regras.guestDeadlineAlertDays),
        installmentAlertDays: Number(regras.installmentAlertDays),
        shifts: TURNOS.map((t) => ({ shift: t, capacity: comoNumero(turnos[t].capacidade), startTime: turnos[t].inicio || null, endTime: turnos[t].fim || null })),
      });
      setResultado({ erro: false, texto: "Turnos e regras salvos." });
      onGravou();
    } catch (e) {
      setResultado({ erro: true, texto: mensagemDe(e, "Não consegui salvar.") });
    } finally {
      setSalvando(false);
    }
  };

  return (
    <section className="rs-secao" aria-labelledby="rs-regras">
      <h3 id="rs-regras">Turnos e regras</h3>
      <p className="rs-sub">Sem capacidade informada, a agenda mostra o total de pessoas sem indicar lotação.</p>
      <form onSubmit={salvar} noValidate className="rs-bloco">
        {TURNOS.map((t) => (
          <fieldset key={t} className="rs-turno-regra">
            <legend>{ROTULO_DO_TURNO[t]}</legend>
            <TextField label="Capacidade" aria-label={`Capacidade do ${ROTULO_DO_TURNO[t]}`} type="number" inputMode="numeric" min={1}
              value={turnos[t].capacidade} onChange={(e) => mudarTurno(t, { capacidade: e.target.value })} />
            <TextField label="Início" aria-label={`Início do ${ROTULO_DO_TURNO[t]}`} type="time" value={turnos[t].inicio}
              onChange={(e) => mudarTurno(t, { inicio: e.target.value })} />
            <TextField label="Fim" aria-label={`Fim do ${ROTULO_DO_TURNO[t]}`} type="time" value={turnos[t].fim}
              onChange={(e) => mudarTurno(t, { fim: e.target.value })} />
          </fieldset>
        ))}
        <div className="rs-linha">
          {REGRAS.map(([campo, rotulo]) => (
            <TextField key={campo} label={rotulo} type="number" inputMode="numeric" min={0} value={regras[campo]}
              onChange={(e) => { setRegras((atual) => ({ ...atual, [campo]: e.target.value })); setResultado(null); }} />
          ))}
        </div>
        {resultado && <Alert tone={resultado.erro ? "error" : "success"}>{resultado.texto}</Alert>}
        <div><Button type="submit" disabled={salvando}>{salvando ? "Salvando…" : "Salvar turnos e regras"}</Button></div>
      </form>
    </section>
  );
}
