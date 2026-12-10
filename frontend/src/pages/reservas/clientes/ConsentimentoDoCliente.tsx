// LGPD: o estado atual e a prova de cada autorização e retirada.
import { useState } from "react";

import { registrarConsentimento, type ClienteCompleto } from "../../../api/customers";
import type { Canal } from "../../../api/reservations";
import { Alert, Button, Select, StatusBadge } from "../../../design-system";
import { ROTULO_DO_CANAL, momentoBr } from "../formato";
import { useGravacao } from "../useGravacao";

type Props = {
  cliente: ClienteCompleto; canais: Canal[]; podeEditar: boolean;
  onMudou: (cliente: ClienteCompleto) => void; onRecarregar: () => void;
};

export function ConsentimentoDoCliente({ cliente, canais, podeEditar, onMudou, onRecarregar }: Props) {
  const [canal, setCanal] = useState<Canal | "">("");
  const { gravando, falha, gravar } = useGravacao();
  const autorizou = cliente.marketingConsent;
  const registrar = () => {
    if (!canal) return;
    void gravar(() => registrarConsentimento(cliente.id, { granted: !autorizou, channel: canal }), (novo) => { setCanal(""); onMudou(novo); }, onRecarregar);
  };

  return (
    <section className="rs-secao" aria-labelledby="cl-consentimento-titulo">
      <div className="rs-secao-topo">
        <h3 id="cl-consentimento-titulo">Consentimento para divulgação</h3>
        <StatusBadge tone={autorizou ? "success" : "neutral"}>{autorizou ? "Autorizou" : "Não autorizou"}</StatusBadge>
      </div>
      {podeEditar && (
        <div className="cl-consentir">
          <Select label="Canal em que o cliente respondeu" value={canal} disabled={gravando} onChange={(e) => setCanal(e.target.value as Canal | "")}
            options={[{ value: "", label: "Escolha" }, ...canais.map((c) => ({ value: c, label: ROTULO_DO_CANAL[c] }))]} />
          <Button variant="secondary" disabled={!canal || gravando} onClick={registrar}>{autorizou ? "Registrar retirada do aceite" : "Registrar aceite"}</Button>
        </div>
      )}
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
      {cliente.consentLog.length === 0
        ? <p className="rs-sub">Nenhum registro de autorização.</p>
        : (
          <ol className="rs-historico">
            {cliente.consentLog.map((p) => (
              <li key={`${p.createdAt}-${p.granted}`}>
                <strong>{p.granted ? "Aceite registrado" : "Aceite retirado"}</strong>
                <span className="rs-sub">{[momentoBr(p.createdAt), ROTULO_DO_CANAL[p.channel], p.userName].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ol>
        )}
    </section>
  );
}
