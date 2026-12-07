import { useState } from "react";

import { getResponsaveis, salvarEvento, type FichaDoEvento } from "../../../api/reservationEvents";
import { Select, TextField, Textarea } from "../../../design-system";
import { maskMoney } from "../../../utils/format";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { useCarga } from "../useCarga";
import { useGravacao } from "../useGravacao";
import { RodapeDaEdicao, useRascunho, type ControleDaSecao } from "./edicao";
import { oQueFaltaNoOrcamento, orcamentoParaEnvio, rascunhoDoOrcamento, soDigitos, type RascunhoDoOrcamento } from "./orcamento";

export const CONVIDADOS_SEM_VALORES = "Mínimo e convidados confirmados mudam o total do evento: só quem edita os valores de eventos altera.";

type Props = { ficha: FichaDoEvento; editaValores: boolean; controle: ControleDaSecao };

export function EditarOrcamento({ ficha, editaValores, controle }: Props) {
  const evento = ficha.event;
  const [versao] = useState(evento?.updatedAt ?? null);
  const { rascunho: r, setRascunho, pendente } = useRascunho(() => rascunhoDoOrcamento(evento), controle.onPendente);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const responsaveis = useCarga(getResponsaveis);
  const mudar = (parte: Partial<RascunhoDoOrcamento>) => {
    setRascunho((atual) => ({ ...atual, ...parte }));
    setFalha(null);
  };

  const opcoes = (responsaveis.dados?.items ?? []).map((u) => ({ value: u.id, label: u.name }));
  // Responsável desativado continua gravado: sem esta opção o campo pareceria vazio.
  if (r.responsavel && !opcoes.some((o) => o.value === r.responsavel)) {
    opcoes.push({ value: r.responsavel, label: evento?.responsibleName ?? "Responsável atual" });
  }

  const salvar = () => {
    const falta = oQueFaltaNoOrcamento(r);
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(
      () => salvarEvento(ficha.reservation.id, orcamentoParaEnvio(r, versao, editaValores)),
      (nova) => controle.onSalvou(nova, evento ? "Orçamento salvo." : "Orçamento criado."),
    );
  };

  return (
    <fieldset className="rs-campos" disabled={gravando}>
      <div className="rs-linha">
        <TextField label="Nome do pacote" maxLength={120} value={r.pacote} onChange={(e) => mudar({ pacote: e.target.value })} />
        <Select label="Responsável" value={r.responsavel} onChange={(e) => mudar({ responsavel: e.target.value })}
          options={[{ value: "", label: "Ninguém definido" }, ...opcoes]} />
      </div>
      {responsaveis.erro && <FalhaDeCarga mensagem={responsaveis.erro} onTentar={responsaveis.recarregar} />}
      <Textarea label="Descrição do cardápio" rows={3} maxLength={4000} value={r.cardapio} onChange={(e) => mudar({ cardapio: e.target.value })} />
      {editaValores && (
        <div className="rs-linha">
          <TextField label="Valor por pessoa (R$)" inputMode="numeric" autoComplete="off" placeholder="0,00" value={r.preco}
            onChange={(e) => mudar({ preco: maskMoney(e.target.value) })} />
          <TextField label="Desconto (R$)" inputMode="numeric" autoComplete="off" placeholder="0,00" value={r.desconto}
            onChange={(e) => mudar({ desconto: maskMoney(e.target.value) })} />
        </div>
      )}
      <div className="rs-linha">
        <TextField label="Mínimo garantido (pessoas)" inputMode="numeric" autoComplete="off" value={r.minimo} disabled={!editaValores}
          onChange={(e) => mudar({ minimo: soDigitos(e.target.value) })} />
        <TextField label="Convidados confirmados" inputMode="numeric" autoComplete="off" value={r.confirmados} disabled={!editaValores}
          onChange={(e) => mudar({ confirmados: soDigitos(e.target.value) })} />
        <TextField label="Confirmar convidados até" type="date" value={r.prazo} onChange={(e) => mudar({ prazo: e.target.value })} />
      </div>
      {!editaValores && <p className="rs-sub">{CONVIDADOS_SEM_VALORES}</p>}
      <TextField label="Link do orçamento ou contrato" type="url" maxLength={500} autoComplete="off" placeholder="https://"
        value={r.link} onChange={(e) => mudar({ link: e.target.value })} />
      <RodapeDaEdicao falha={falha} gravando={gravando} pendente={pendente} salvar="Salvar orçamento" onSalvar={salvar}
        onFechar={controle.onFechar} onRecarregar={controle.onRecarregar} />
    </fieldset>
  );
}
