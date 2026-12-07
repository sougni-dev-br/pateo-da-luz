// Lançamento do consumo e do pagamento da mesa. Só registro: não vai ao Caixa nem ao DRE.
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { salvarConsumo, type FichaDaReserva, type OpcoesDeReserva } from "../../api/reservations";
import { Alert, Button, IconButton, Money, TextField } from "../../design-system";
import { BuscaDePrato } from "./BuscaDePrato";
import {
  consumoParaEnvio, itemAvulso, itemDoPrato, oQueFaltaNoConsumo, pagamentoNovo, precoDigitado, quantidadeDigitada,
  rascunhoDoConsumo, subtotalDaLinha, totaisDoRascunho, type LinhaDeItem, type LinhaDePagamento, type Rascunho,
} from "./consumo";
import { PagamentosDoConsumo } from "./PagamentosDoConsumo";
import { TotaisDaMesa } from "./TotaisDaMesa";
import { useGravacao } from "./useGravacao";

type Props = {
  ficha: FichaDaReserva;
  formas: OpcoesDeReserva["paymentMethods"];
  /** A situação está sendo gravada: a resposta recarrega o editor. */
  travado: boolean;
  onPendente: (pendente: boolean) => void;
  onSalvou: (ficha: FichaDaReserva) => void;
  onRecarregar: () => void;
};

/** A comparação ignora a chave de cada linha, que só serve para a tela. */
const assinatura = (r: Rascunho) => JSON.stringify(r, (nome, valor) => (nome === "chave" ? undefined : valor));

export function EditorDeConsumo({ ficha, formas, travado, onPendente, onSalvou, onRecarregar }: Props) {
  const [inicial] = useState(() => rascunhoDoConsumo(ficha.consumption));
  const [rascunho, setRascunho] = useState(inicial);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const pendente = assinatura(rascunho) !== assinatura(inicial);
  const totais = totaisDoRascunho(rascunho, ficha.consumption.deposit, ficha.actualPeople);

  useEffect(() => {
    onPendente(pendente);
    return () => onPendente(false);
  }, [pendente, onPendente]);

  const mudar = (parte: Partial<Rascunho> | ((r: Rascunho) => Partial<Rascunho>)) => {
    setRascunho((r) => ({ ...r, ...(typeof parte === "function" ? parte(r) : parte) }));
    setFalha(null);
  };
  const mudarItem = (chave: string, parte: Partial<LinhaDeItem>) =>
    mudar((r) => ({ itens: r.itens.map((i) => (i.chave === chave ? { ...i, ...parte } : i)) }));
  const incluir = (item: LinhaDeItem) => mudar((r) => ({ itens: [...r.itens, item] }));

  const salvar = () => {
    const falta = oQueFaltaNoConsumo(rascunho);
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(() => salvarConsumo(ficha.id, consumoParaEnvio(rascunho, ficha.updatedAt)), onSalvou);
  };

  return (
    <fieldset className="rs-consumo" disabled={gravando || travado}>
      <BuscaDePrato onEscolher={(prato) => incluir(itemDoPrato(prato))} />
      {rascunho.itens.length === 0 && <p className="rs-vazio">Nenhum item lançado.</p>}
      <ol className="rs-linhas" aria-label="Itens da mesa">
        {rascunho.itens.map((i, n) => (
          <li key={i.chave} className="rs-item-consumo">
            <TextField label={`Descrição do item ${n + 1}`} maxLength={160} value={i.descricao}
              onChange={(e) => mudarItem(i.chave, { descricao: e.target.value })} />
            <TextField label={`Quantidade do item ${n + 1}`} inputMode="decimal" autoComplete="off" value={i.quantidade}
              onChange={(e) => mudarItem(i.chave, { quantidade: quantidadeDigitada(e.target.value) })} />
            <TextField label={`Preço unitário do item ${n + 1} (R$)`} inputMode="numeric" autoComplete="off" placeholder="0,00" value={i.preco}
              onChange={(e) => mudarItem(i.chave, { preco: precoDigitado(e.target.value) })} />
            <span className="rs-subtotal"><small>Subtotal</small><Money value={subtotalDaLinha(i)} /></span>
            <IconButton variant="danger" label={`Remover item ${n + 1}`} icon={<Trash2 size={18} aria-hidden="true" />}
              onClick={() => mudar((r) => ({ itens: r.itens.filter((x) => x.chave !== i.chave) }))} />
          </li>
        ))}
      </ol>
      <div className="rs-botoes">
        <Button variant="secondary" leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={() => incluir(itemAvulso())}>Item avulso</Button>
      </div>

      <PagamentosDoConsumo linhas={rascunho.pagamentos} formas={formas}
        onMudar={(pagamentos: LinhaDePagamento[]) => mudar({ pagamentos })}
        onIncluir={() => mudar((r) => ({ pagamentos: [...r.pagamentos, pagamentoNovo(totais.difference ?? 0)] }))} />
      <TextField label="Número da venda no PDV (opcional)" maxLength={60} value={rascunho.pdv} onChange={(e) => mudar({ pdv: e.target.value })} />

      <TotaisDaMesa totais={totais} />
      <p className="rs-sub">Só registro: o consumo não é lançado no Caixa, no Faturamento nem no DRE.</p>
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
      <div className="rs-botoes rs-botoes--fim">
        {falha?.desatualizada && <Button variant="secondary" onClick={onRecarregar}>Carregar a versão atual</Button>}
        {pendente && <Button variant="secondary" disabled={gravando} onClick={() => mudar(inicial)}>Descartar alterações</Button>}
        <Button disabled={!pendente || gravando} onClick={salvar}>Salvar consumo</Button>
      </div>
    </fieldset>
  );
}
