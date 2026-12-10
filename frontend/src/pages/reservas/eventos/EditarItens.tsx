import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { salvarItensDoEvento, type FichaDoEvento, type TipoDeItem } from "../../../api/reservationEvents";
import { useSession } from "../../../context/SessionContext";
import { Button, IconButton, TextField } from "../../../design-system";
import { hasPermission } from "../../../lib/permissions";
import { maskMoney } from "../../../utils/format";
import { BuscaDePrato } from "../BuscaDePrato";
import { quantidadeDigitada } from "../consumo";
import { useGravacao } from "../useGravacao";
import { RodapeDaEdicao, useRascunho, type ControleDaSecao } from "./edicao";
import { itensParaEnvio, linhaDoPrato, linhaNova, linhasDosItens, nomeDaLinha, oQueFaltaNosItens, type LinhaDoEvento } from "./itens";

type Props = { ficha: FichaDoEvento; editaValores: boolean; controle: ControleDaSecao };

export function EditarItens({ ficha, editaValores, controle }: Props) {
  const { user } = useSession();
  const evento = ficha.event!;
  const [versao] = useState(evento.updatedAt);
  const { rascunho: linhas, setRascunho, pendente } = useRascunho(() => linhasDosItens(evento.items), controle.onPendente);
  const { gravando, falha, setFalha, gravar } = useGravacao();

  const aplicar = (mudanca: (atual: LinhaDoEvento[]) => LinhaDoEvento[]) => {
    setRascunho(mudanca);
    setFalha(null);
  };
  const mudar = (chave: string, parte: Partial<LinhaDoEvento>) => aplicar((atual) => atual.map((l) => (l.chave === chave ? { ...l, ...parte } : l)));
  const incluir = (linha: LinhaDoEvento) => aplicar((atual) => [...atual, linha]);

  const salvar = () => {
    const falta = oQueFaltaNosItens(linhas, editaValores);
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(
      () => salvarItensDoEvento(ficha.reservation.id, { updatedAt: versao, items: itensParaEnvio(linhas, editaValores) }),
      (nova) => controle.onSalvou(nova, "Cardápio e extras salvos."),
    );
  };

  const grupo = (kind: TipoDeItem) => (
    <ol className="rs-linhas" aria-label={kind === "EXTRA" ? "Extras" : "Itens do cardápio"}>
      {linhas.filter((l) => l.kind === kind).map((l, n) => {
        const nome = nomeDaLinha(kind, n + 1);
        return (
          <li key={l.chave} className={`ev-item${kind === "EXTRA" ? " ev-item--extra" : ""}`}>
            <TextField label={`Descrição do ${nome}`} maxLength={160} value={l.descricao} onChange={(e) => mudar(l.chave, { descricao: e.target.value })} />
            <TextField label={`Quantidade do ${nome}`} inputMode="decimal" autoComplete="off" value={l.quantidade}
              onChange={(e) => mudar(l.chave, { quantidade: quantidadeDigitada(e.target.value) })} />
            {kind === "EXTRA" && (
              <TextField label={`Preço unitário do ${nome} (R$)`} inputMode="numeric" autoComplete="off" placeholder="0,00" value={l.preco}
                onChange={(e) => mudar(l.chave, { preco: maskMoney(e.target.value) })} />
            )}
            <IconButton variant="danger" label={`Remover ${nome}`} icon={<Trash2 size={18} aria-hidden="true" />}
              onClick={() => aplicar((atual) => atual.filter((x) => x.chave !== l.chave))} />
          </li>
        );
      })}
    </ol>
  );

  return (
    <fieldset className="rs-campos" disabled={gravando}>
      <h4 className="rs-subtitulo">Cardápio (coberto pelo valor por pessoa)</h4>
      {hasPermission(user, "reservations", "view") && <BuscaDePrato semPreco={!ficha.canSeeValues} vazio="Nenhum prato encontrado. Use “Item do cardápio”." onEscolher={(prato) => incluir(linhaDoPrato(prato))} />}
      {grupo("CARDAPIO")}
      <div className="rs-botoes">
        <Button variant="secondary" leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={() => incluir(linhaNova("CARDAPIO"))}>Item do cardápio</Button>
      </div>
      <h4 className="rs-subtitulo">Extras (cobrados à parte)</h4>
      {editaValores ? (
        <>
          {grupo("EXTRA")}
          <div className="rs-botoes">
            <Button variant="secondary" leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={() => incluir(linhaNova("EXTRA"))}>Extra</Button>
          </div>
        </>
      ) : (
        <p className="rs-sub">Sem permissão para editar valores: os extras ficam como estão.</p>
      )}
      <RodapeDaEdicao falha={falha} gravando={gravando} pendente={pendente} salvar="Salvar cardápio e extras" onSalvar={salvar}
        onFechar={controle.onFechar} onRecarregar={controle.onRecarregar} />
    </fieldset>
  );
}
