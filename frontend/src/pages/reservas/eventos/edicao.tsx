// O que as edições do evento têm em comum: uma seção por vez, aviso de descarte e rodapé de gravação.
import { useEffect, useState } from "react";

import type { FichaDoEvento } from "../../../api/reservationEvents";
import { Alert, Button } from "../../../design-system";
import type { FalhaDeGravacao } from "../useGravacao";

export const AVISO_DE_DESCARTE = "Há alterações não salvas neste evento. Sair e perder?";

export type Secao = "etapa" | "orcamento" | "itens" | "programacao" | "parcelas" | "devolucao";

/** O que a tela entrega a cada seção. Só uma fica aberta: as versões não se atropelam. */
export type ControleDaSecao = {
  aberta: boolean;
  /** Outra seção está aberta ou gravando, ou o evento está sendo relido. */
  bloqueada: boolean;
  /** Outra seção está aberta: erro antigo daqui deixa de valer. */
  outraAberta: boolean;
  onAbrir: () => void;
  onFechar: () => void;
  onPendente: (pendente: boolean) => void;
  onSalvou: (ficha: FichaDoEvento, aviso: string) => void;
  onRecarregar: () => void;
};

/** A comparação ignora a chave das linhas, que só serve para a tela. */
const assinatura = (valor: unknown) => JSON.stringify(valor, (nome, v) => (nome === "chave" ? undefined : v));

/** O "Carregar a versão atual" de uma recusa antiga não pode sobrar enquanto se digita em outra seção. */
export function useEsquecerFalha(outraAberta: boolean, setFalha: (falha: null) => void) {
  useEffect(() => {
    if (outraAberta) setFalha(null);
  }, [outraAberta, setFalha]);
}

export function useRascunho<T>(criar: () => T, onPendente: (pendente: boolean) => void) {
  const [inicial] = useState(criar);
  const [rascunho, setRascunho] = useState(inicial);
  const pendente = assinatura(rascunho) !== assinatura(inicial);
  useEffect(() => {
    onPendente(pendente);
    return () => onPendente(false);
  }, [pendente, onPendente]);
  return { rascunho, setRascunho, pendente };
}

type RodapeProps = {
  falha: FalhaDeGravacao | null; gravando: boolean; pendente: boolean; salvar: string;
  onSalvar: () => void; onFechar: () => void; onRecarregar: () => void;
};

export function RodapeDaEdicao({ falha, gravando, pendente, salvar, onSalvar, onFechar, onRecarregar }: RodapeProps) {
  const cancelar = () => {
    if (!pendente || window.confirm("Descartar o que foi alterado aqui?")) onFechar();
  };
  const carregarAtual = () => {
    onFechar();
    onRecarregar();
  };
  return (
    <>
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
      <div className="rs-botoes rs-botoes--fim">
        {falha?.desatualizada && <Button variant="secondary" onClick={carregarAtual}>Carregar a versão atual</Button>}
        <Button variant="secondary" disabled={gravando} onClick={cancelar}>Cancelar edição</Button>
        <Button disabled={gravando} onClick={onSalvar}>{salvar}</Button>
      </div>
    </>
  );
}
