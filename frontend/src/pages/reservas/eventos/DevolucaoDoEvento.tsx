// Devolução ao cliente que não compareceu: só registro. Registrada, o evento sai da receita contratada;
// nada vai ao Caixa nem ao DRE.
import { Undo2 } from "lucide-react";
import { useState } from "react";

import { registrarDevolucao, type FichaDoEvento } from "../../../api/reservationEvents";
import { Alert, Button, Money, TextField, Textarea } from "../../../design-system";
import { hojeLocalIso } from "../../../lib/datas";
import { maskMoney, numeroBr } from "../../../utils/format";
import { useGravacao } from "../useGravacao";
import { RodapeDaEdicao, useRascunho, type ControleDaSecao } from "./edicao";
import { diaBr } from "../formato";

type Props = { ficha: FichaDoEvento; podeEditar: boolean; aviso: string | null; controle: ControleDaSecao };

export const SEM_VALORES_NA_DEVOLUCAO = "Data e valor da devolução só aparecem para quem vê os valores de eventos.";

export function DevolucaoDoEvento({ ficha, podeEditar, aviso, controle }: Props) {
  const evento = ficha.event!;
  const { gravando, falha, gravar } = useGravacao();
  const remover = () => {
    if (!window.confirm("Remover a devolução? O evento volta a contar na receita contratada.")) return;
    void gravar(
      () => registrarDevolucao(ficha.reservation.id, { updatedAt: evento.updatedAt, refund: null }),
      (nova) => controle.onSalvou(nova, "Devolução removida."),
    );
  };
  const devolucao = evento.refund ?? null;
  return (
    <section className="rs-secao" aria-labelledby="ev-devolucao-titulo">
      <div className="rs-secao-topo">
        <h3 id="ev-devolucao-titulo">Devolução ao cliente</h3>
        {podeEditar && !controle.aberta && !evento.hasRefund && (
          <Button variant="secondary" size="sm" leadingIcon={<Undo2 size={16} aria-hidden="true" />} disabled={controle.bloqueada} onClick={controle.onAbrir}>
            Registrar devolução
          </Button>
        )}
      </div>
      {aviso && <p className="rs-achado" role="status">{aviso}</p>}
      {controle.aberta ? <Registrar ficha={ficha} controle={controle} /> : (
        <>
          {!evento.hasRefund && <p className="rs-sub">O cliente não compareceu. Sem devolução registrada, o evento continua na receita contratada.</p>}
          {evento.hasRefund && devolucao && (
            <div className="ev-devolucao">
              <p className="ev-devolucao-valor">Devolvido em {diaBr(devolucao.date)}: <Money value={devolucao.amount} /></p>
              {devolucao.notes && <p className="rs-sub">{devolucao.notes}</p>}
              <p className="rs-sub">Com a devolução, o evento sai da receita contratada.</p>
            </div>
          )}
          {evento.hasRefund && !ficha.canSeeValues && (
            <p className="rs-sub">Devolução registrada: o evento sai da receita contratada. {SEM_VALORES_NA_DEVOLUCAO}</p>
          )}
          {evento.hasRefund && podeEditar && (
            <div className="rs-botoes">
              <Button variant="secondary" size="sm" disabled={controle.bloqueada || gravando} onClick={remover}>Remover devolução</Button>
            </div>
          )}
          {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
        </>
      )}
    </section>
  );
}

type Rascunho = { data: string; valor: string; observacao: string };

function Registrar({ ficha, controle }: { ficha: FichaDoEvento; controle: ControleDaSecao }) {
  const hoje = hojeLocalIso();
  const [versao] = useState(ficha.event!.updatedAt);
  const { rascunho: r, setRascunho, pendente } = useRascunho<Rascunho>(() => ({ data: hoje, valor: "", observacao: "" }), controle.onPendente);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const mudar = (parte: Partial<Rascunho>) => {
    setRascunho((atual) => ({ ...atual, ...parte }));
    setFalha(null);
  };
  const salvar = () => {
    const valor = r.valor ? numeroBr(r.valor) : 0;
    const falta = !r.data ? "Informe a data da devolução." : r.data > hoje ? "A data da devolução não pode estar no futuro." : r.data < ficha.reservation.date ? "A data da devolução não pode ser anterior ao dia do evento." : valor <= 0 ? "Informe o valor devolvido." : null;
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(
      () => registrarDevolucao(ficha.reservation.id, { updatedAt: versao, refund: { date: r.data, amount: valor, notes: r.observacao.trim() || null } }),
      (nova) => controle.onSalvou(nova, "Devolução registrada."),
    );
  };
  return (
    <fieldset className="rs-campos" disabled={gravando}>
      <div className="rs-linha">
        <TextField label="Data da devolução" type="date" min={ficha.reservation.date} max={hoje} value={r.data} onChange={(e) => mudar({ data: e.target.value })} />
        <TextField label="Valor devolvido (R$)" inputMode="numeric" autoComplete="off" placeholder="0,00" value={r.valor}
          onChange={(e) => mudar({ valor: maskMoney(e.target.value) })} />
      </div>
      <Textarea label="Observação" rows={2} maxLength={300} value={r.observacao} onChange={(e) => mudar({ observacao: e.target.value })} />
      <p className="rs-sub">É só um registro: nada é lançado no Caixa nem no DRE.</p>
      <RodapeDaEdicao falha={falha} gravando={gravando} pendente={pendente} salvar="Salvar devolução" onSalvar={salvar}
        onFechar={controle.onFechar} onRecarregar={controle.onRecarregar} />
    </fieldset>
  );
}
