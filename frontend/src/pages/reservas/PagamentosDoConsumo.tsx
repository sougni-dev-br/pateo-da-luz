import { Plus, Trash2 } from "lucide-react";

import type { OpcoesDeReserva } from "../../api/reservations";
import { Button, IconButton, Select, TextField } from "../../design-system";
import { precoDigitado, type LinhaDePagamento } from "./consumo";

type Props = {
  linhas: LinhaDePagamento[];
  formas: OpcoesDeReserva["paymentMethods"];
  onMudar: (linhas: LinhaDePagamento[]) => void;
  onIncluir: () => void;
};

/** Pagamento antigo sem forma no cadastro: guarda só o nome que tinha. */
const SO_O_NOME = "__nome";

function opcoesDa(linha: LinhaDePagamento, formas: Props["formas"]) {
  const lista = formas.map((f) => ({ value: f.id, label: f.name }));
  const foraDaLista = linha.rotulo && !formas.some((f) => f.id === linha.formaId);
  const anterior = foraDaLista ? [{ value: linha.formaId || SO_O_NOME, label: linha.rotulo }] : [];
  return [{ value: "", label: "Escolha" }, ...lista, ...anterior];
}

export function PagamentosDoConsumo({ linhas, formas, onMudar, onIncluir }: Props) {
  const mudar = (chave: string, parte: Partial<LinhaDePagamento>) => onMudar(linhas.map((l) => (l.chave === chave ? { ...l, ...parte } : l)));
  return (
    <div className="rs-bloco">
      <h4 className="rs-subtitulo">Pagamentos do fechamento</h4>
      <ol className="rs-linhas" aria-label="Pagamentos da mesa">
        {linhas.map((l, n) => (
          <li key={l.chave} className="rs-pagamento-linha">
            <Select label={`Forma do pagamento ${n + 1}`} value={l.formaId || (l.rotulo ? SO_O_NOME : "")} options={opcoesDa(l, formas)}
              onChange={(e) => { if (e.target.value !== SO_O_NOME) mudar(l.chave, { formaId: e.target.value, rotulo: "" }); }} />
            <TextField label={`Valor do pagamento ${n + 1} (R$)`} inputMode="numeric" autoComplete="off" placeholder="0,00" value={l.valor}
              onChange={(e) => mudar(l.chave, { valor: precoDigitado(e.target.value) })} />
            <IconButton variant="danger" label={`Remover pagamento ${n + 1}`} icon={<Trash2 size={18} aria-hidden="true" />}
              onClick={() => onMudar(linhas.filter((x) => x.chave !== l.chave))} />
          </li>
        ))}
      </ol>
      <div className="rs-botoes">
        <Button variant="secondary" leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={onIncluir}>Adicionar pagamento</Button>
      </div>
    </div>
  );
}
