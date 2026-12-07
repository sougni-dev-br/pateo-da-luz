// Formulários de parcela: lançar ou alterar, e dar baixa.
import { useEffect, useState } from "react";

import type { DadosDaParcela, Parcela, TipoDeParcela } from "../../../api/reservationEvents";
import { Alert, Button, Select, TextField } from "../../../design-system";
import { hojeLocalIso } from "../../../lib/datas";
import { maskMoney, moneyToMasked, numeroBr } from "../../../utils/format";
import { useAvisoAoFechar } from "../avisoAoFechar";

type ParcelaProps = {
  parcela: Parcela | null; aceitaSinal: boolean; gravando: boolean;
  onSalvar: (dados: DadosDaParcela) => void; onVoltar: () => void; onPendente: (pendente: boolean) => void;
};

export function FormularioDeParcela({ parcela, aceitaSinal, gravando, onSalvar, onVoltar, onPendente }: ParcelaProps) {
  const [tipo, setTipo] = useState<TipoDeParcela>(parcela?.kind ?? "PARCELA");
  const [valor, setValor] = useState(moneyToMasked(parcela?.amount));
  const [vencimento, setVencimento] = useState(parcela?.dueDate ?? "");
  const [obs, setObs] = useState(parcela?.notes ?? "");
  const [falta, setFalta] = useState<string | null>(null);
  const [mexeu, setMexeu] = useState(false);
  useAvisoAoFechar(mexeu);
  const mudar = (acao: () => void) => {
    acao();
    setFalta(null);
    setMexeu(true);
    onPendente(true);
  };
  const salvar = () => {
    if (numeroBr(valor) <= 0) return setFalta("Informe o valor da parcela.");
    if (!vencimento) return setFalta("Informe o vencimento.");
    onSalvar({ kind: tipo, amount: numeroBr(valor), dueDate: vencimento, notes: obs.trim() || null });
  };
  const voltar = () => {
    if (!mexeu || window.confirm("Descartar o que foi preenchido?")) onVoltar();
  };
  const tipos = [{ value: "PARCELA", label: "Parcela" }, ...(aceitaSinal || parcela?.kind === "SINAL" ? [{ value: "SINAL", label: "Sinal" }] : [])];
  return (
    <fieldset className="rs-edicao ev-form" disabled={gravando}>
      <div className="rs-linha">
        <Select label="Tipo de parcela" value={tipo} onChange={(e) => mudar(() => setTipo(e.target.value as TipoDeParcela))} options={tipos} />
        <TextField label="Valor (R$)" inputMode="numeric" autoComplete="off" placeholder="0,00" value={valor}
          onChange={(e) => mudar(() => setValor(maskMoney(e.target.value)))} />
        <TextField label="Vencimento" type="date" value={vencimento} onChange={(e) => mudar(() => setVencimento(e.target.value))} />
      </div>
      <TextField label="Observação (opcional)" maxLength={500} value={obs} onChange={(e) => mudar(() => setObs(e.target.value))} />
      {falta && <Alert tone="error" role="alert">{falta}</Alert>}
      <div className="rs-botoes rs-botoes--fim">
        <Button variant="secondary" onClick={voltar}>Voltar</Button>
        <Button onClick={salvar}>Salvar parcela</Button>
      </div>
    </fieldset>
  );
}

type BaixaProps = {
  formas: Array<{ id: string; name: string }>; gravando: boolean;
  onConfirmar: (dados: { paidDate: string; paymentMethodId: string | null }) => void; onVoltar: () => void; onPendente: (pendente: boolean) => void;
};

export function FormularioDeBaixa({ formas, gravando, onConfirmar, onVoltar, onPendente }: BaixaProps) {
  const hoje = hojeLocalIso();
  const [data, setData] = useState(hoje);
  const [forma, setForma] = useState("");
  const mexeu = forma !== "" || data !== hoje;
  useAvisoAoFechar(mexeu);
  useEffect(() => {
    onPendente(mexeu);
  }, [mexeu, onPendente]);
  const voltar = () => {
    if (!mexeu || window.confirm("Descartar o que foi preenchido?")) onVoltar();
  };
  return (
    <fieldset className="rs-edicao ev-form" disabled={gravando}>
      <div className="rs-linha">
        <TextField label="Data do pagamento" type="date" max={hoje} value={data} onChange={(e) => setData(e.target.value)} />
        <Select label="Forma de pagamento" value={forma} onChange={(e) => setForma(e.target.value)}
          options={[{ value: "", label: "Não informada" }, ...formas.map((f) => ({ value: f.id, label: f.name }))]} />
      </div>
      <div className="rs-botoes rs-botoes--fim">
        <Button variant="secondary" onClick={voltar}>Voltar</Button>
        <Button disabled={!data || data > hoje} onClick={() => onConfirmar({ paidDate: data, paymentMethodId: forma || null })}>Confirmar baixa</Button>
      </div>
    </fieldset>
  );
}
