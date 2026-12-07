// LGPD: apaga quem é a pessoa. Não tem volta, e por isso pede a confirmação em dois passos.
import { useState } from "react";

import { anonimizarCliente, type ClienteCompleto } from "../../../api/customers";
import { Alert, Button } from "../../../design-system";
import { useGravacao } from "../useGravacao";

type Props = { id: string; onAnonimizado: (cliente: ClienteCompleto) => void; onRecarregar: () => void };

export function AnonimizarCliente({ id, onAnonimizado, onRecarregar }: Props) {
  const [aberta, setAberta] = useState(false);
  const [entendi, setEntendi] = useState(false);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const desistir = () => { setAberta(false); setEntendi(false); setFalha(null); };

  return (
    <section className="rs-secao" aria-labelledby="cl-anonimizar-titulo">
      <h3 id="cl-anonimizar-titulo">Privacidade</h3>
      {!aberta && (
        <div className="rs-botoes">
          <Button variant="secondary" onClick={() => setAberta(true)}>Anonimizar cliente</Button>
        </div>
      )}
      {aberta && (
        <>
          <Alert tone="warning">
            Nome, telefones, e-mail, aniversário e todos os textos livres do cliente e das reservas dele são apagados. Datas,
            quantidades e valores ficam. Reserva em aberto, evento sem desfecho ou parcela pendente impedem a anonimização.
          </Alert>
          <label className="rs-marcar">
            <input type="checkbox" checked={entendi} disabled={gravando} onChange={(e) => setEntendi(e.target.checked)} /> Entendo que não tem volta
          </label>
          {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
          <div className="rs-botoes">
            <Button variant="secondary" disabled={gravando} onClick={desistir}>Desistir</Button>
            <Button variant="danger" disabled={!entendi || gravando} onClick={() => void gravar(() => anonimizarCliente(id), onAnonimizado, onRecarregar)}>Anonimizar definitivamente</Button>
          </div>
        </>
      )}
    </section>
  );
}
