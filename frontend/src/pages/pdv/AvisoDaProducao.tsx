import { useEffect, useState } from "react";

import { pdv, type Pedido } from "../../api/pdv";
import { Alert, Button } from "../../design-system";

/**
 * O envio sai logo depois da resposta e a térmica desligada leva até 5 s para dar erro: relê a conta depois disso, e de
 * novo enquanto houver comanda saindo, até um limite (a rotina do servidor segue tentando).
 */
export const ESPERA_PARA_CONFERIR_MS = 7_000;
export const CONFERENCIAS_MAXIMAS = 4;

const ROTULO = { PRODUCAO: "a comanda", CANCELAMENTO: "o cancelamento", TRANSFERENCIA: "a transferência" } as const;

/**
 * Comandas de produção que não saíram (impressora sem resposta, sem impressora cadastrada) com "Reimprimir".
 * A que ainda está na fila não aparece: some sozinha quando imprime.
 */
export function AvisoDaProducao({ pedido, aoAtualizar }: { pedido: Pedido; aoAtualizar: (p: Pedido) => void }) {
  const pendentes = pedido.impressoesPendentes ?? [];
  const naFila = pendentes.some((i) => i.status === "PENDENTE" || i.status === "IMPRIMINDO");
  const [conferencias, setConferencias] = useState(0);
  const [reimprimindo, setReimprimindo] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Comanda nova na fila (outro lançamento, outra conta): volta a contar as conferências.
  const naFilaAgora = pendentes.filter((i) => i.status === "PENDENTE" || i.status === "IMPRIMINDO").map((i) => i.id).join(",");
  useEffect(() => { setConferencias(0); }, [naFilaAgora, pedido.id]);
  useEffect(() => {
    if (!naFila || conferencias >= CONFERENCIAS_MAXIMAS) return;
    const relogio = window.setTimeout(() => {
      pdv.pedido(pedido.id).then((p) => { aoAtualizar(p); setConferencias((n) => n + 1); }).catch(() => undefined);
    }, ESPERA_PARA_CONFERIR_MS);
    return () => window.clearTimeout(relogio);
  }, [naFila, conferencias, pedido.id, aoAtualizar]);

  const problemas = pendentes.filter((i) => i.status === "FALHOU" || i.status === "SEM_IMPRESSORA");
  if (problemas.length === 0) return null;
  const reimprimir = async (id: string) => {
    setReimprimindo(id);
    setErro(null);
    try {
      const r = await pdv.reimprimirComanda(id);
      if (r.resultado === "FALHOU") setErro(`Não saiu de novo: ${r.ultimoErro ?? "impressora sem resposta"}.`);
      aoAtualizar(await pdv.pedido(pedido.id));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível reimprimir.");
    } finally {
      setReimprimindo(null);
    }
  };
  return (
    <Alert tone="warning">
      <ul className="pdv-aviso-producao">
        {problemas.map((i) => (
          <li key={i.id}>
            <span>
              {i.ambiente}: {ROTULO[i.tipo]} não saiu — {i.status === "SEM_IMPRESSORA" ? "ambiente sem impressora cadastrada" : i.ultimoErro ?? "impressora sem resposta"}.
            </span>
            <Button size="sm" variant="secondary" disabled={reimprimindo !== null} onClick={() => void reimprimir(i.id)}>
              {reimprimindo === i.id ? "Imprimindo…" : "Reimprimir"}
            </Button>
          </li>
        ))}
      </ul>
      {erro && <span>{erro}</span>}
    </Alert>
  );
}
