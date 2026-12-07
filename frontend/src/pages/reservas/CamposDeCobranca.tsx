// Comanda, cortesias e sinal no cadastro da reserva.
import type { OpcoesDeReserva } from "../../api/reservations";
import { Select, TextField } from "../../design-system";
import { maskMoney } from "../../utils/format";
import type { Cobranca } from "./cobranca";
import { Contador } from "./Contador";

type Props = {
  valores: Cobranca;
  hoje: string;
  formas: OpcoesDeReserva["paymentMethods"];
  onMudar: (parte: Partial<Cobranca>) => void;
  /** Sinal e cortesias só para leitura (comanda e motivo continuam livres). */
  travarValores?: boolean;
  /** Quem não pode ver o sinal não recebe os campos dele. */
  semSinal?: boolean;
};

const COMANDAS = [["", "A definir"], ["INDIVIDUAL", "Individual"], ["UNICA", "Única"]] as const;

export function CamposDeCobranca({ valores, hoje, formas, onMudar, travarValores = false, semSinal = false }: Props) {
  const marcarSinal = (tem: boolean) => {
    // A data sugerida não conta como preenchimento: desfazer o sinal não deixa o formulário "sujo".
    const sugerida = tem ? valores.dataDoSinal || hoje : valores.dataDoSinal === hoje ? "" : valores.dataDoSinal;
    onMudar({ temSinal: tem, dataDoSinal: sugerida });
  };

  return (
    <>
      <div className="rs-quando">
        <div className="rs-bloco">
          <fieldset className="rs-grupo">
            <legend>Comanda</legend>
            <div className="rs-opcoes rs-opcoes--tres">
              {COMANDAS.map(([valor, rotulo]) => (
                <label key={rotulo} className="rs-opcao">
                  <input type="radio" name="comanda" checked={valores.comanda === valor} onChange={() => onMudar({ comanda: valor })} />
                  {rotulo}
                </label>
              ))}
            </div>
          </fieldset>
          {!semSinal && (
            <fieldset className="rs-grupo" disabled={travarValores}>
              <legend>Sinal</legend>
              <div className="rs-opcoes rs-opcoes--duas">
                <label className="rs-opcao">
                  <input type="radio" name="sinal" checked={!valores.temSinal} onChange={() => marcarSinal(false)} />
                  Sem sinal
                </label>
                <label className="rs-opcao">
                  <input type="radio" name="sinal" checked={valores.temSinal} onChange={() => marcarSinal(true)} />
                  Sinal pago
                </label>
              </div>
            </fieldset>
          )}
        </div>
        <div className="rs-bloco">
          <Contador rotulo="Cortesias (pessoas que não pagam)" valor={valores.cortesias} desabilitado={travarValores} onChange={(n) => onMudar({ cortesias: n })} />
          <TextField label="Motivo ou outras cortesias" maxLength={300} placeholder="Ex.: aniversariante, sobremesa"
            value={valores.motivoDaCortesia} onChange={(e) => onMudar({ motivoDaCortesia: e.target.value })} />
        </div>
      </div>

      {!semSinal && valores.temSinal && (
        <fieldset className="rs-sinal" aria-label="Dados do sinal" disabled={travarValores}>
          <div className="rs-linha rs-linha--topo">
            <TextField label="Valor do sinal (R$)" type="text" inputMode="numeric" autoComplete="off" placeholder="0,00"
              value={valores.valorDoSinal} onChange={(e) => onMudar({ valorDoSinal: maskMoney(e.target.value) })} />
            <TextField label="Data do pagamento" type="date" max={hoje} value={valores.dataDoSinal} onChange={(e) => onMudar({ dataDoSinal: e.target.value })} />
            <Select label="Forma de pagamento" value={valores.formaDoSinal} onChange={(e) => onMudar({ formaDoSinal: e.target.value })}
              options={[{ value: "", label: "Escolha" }, ...formas.map((f) => ({ value: f.id, label: f.name }))]} />
          </div>
          <TextField label="Observação do sinal" maxLength={500} placeholder="Ex.: quem pagou, comprovante"
            value={valores.obsDoSinal} onChange={(e) => onMudar({ obsDoSinal: e.target.value })} />
          {formas.length === 0 && <p className="rs-aviso">Nenhuma forma de pagamento ativa no cadastro.</p>}
          <p className="rs-sub">Só registro: o sinal não é lançado no Caixa, no Contas a Receber nem no DRE.</p>
        </fieldset>
      )}
    </>
  );
}
