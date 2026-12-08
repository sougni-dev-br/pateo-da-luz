import { Plus, RefreshCw, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { novoClientId, pdv, type ComandaNoMapa, type Mapa, type MesaNoMapa } from "../../api/pdv";
import { Dialog } from "../../components/ui/Dialog";
import { Alert, Button, EmptyState } from "../../design-system";
import { centavos, reais } from "../../lib/dinheiro";
import { useAcao } from "./useAcao";

const ATUALIZAR_MS = 15_000;
const STATUS: Record<MesaNoMapa["status"], string> = { LIVRE: "Livre", OCUPADA: "Ocupada", CONTA_PEDIDA: "Conta pedida" };

export function minutosDesde(iso: string, agora = Date.now()) {
  const minutos = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000));
  return minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, "0")}`;
}

type Props = { sessaoId: string; podeVender: boolean; aoAbrirConta: (pedidoId: string) => void };

export function MapaDeMesas({ sessaoId, podeVender, aoAbrirConta }: Props) {
  const [mapa, setMapa] = useState<Mapa | null>(null);
  const [escolha, setEscolha] = useState<MesaNoMapa | null>(null);
  const { ocupado, erro, rodar } = useAcao();

  // Abrir a mesa é um toque, sem perguntar pessoas: a divisão (se houver) é decidida no fechamento.
  // O ocupado segura o toque duplo. Se a abertura falhar (a rede caiu depois de o servidor gravar), tocar de novo
  // na mesma mesa reenvia o mesmo clientId e recebe a mesma conta, em vez de abrir uma segunda comanda.
  const tentativa = useRef<{ alvo: string; clientId: string } | null>(null);
  const abrir = async (mesa: MesaNoMapa | null) => {
    if (ocupado) return;
    const alvo = mesa?.id ?? "balcao";
    if (tentativa.current?.alvo !== alvo) tentativa.current = { alvo, clientId: novoClientId() };
    const { clientId } = tentativa.current;
    const pedido = await rodar(() => pdv.abrirComanda({ clientId, mesaId: mesa?.id, sessaoId }));
    if (!pedido) return;
    tentativa.current = null;
    aoAbrirConta(pedido.id);
  };

  const carregar = useCallback(() => rodar(async () => setMapa(await pdv.mapa())), [rodar]);
  useEffect(() => {
    void carregar();
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void carregar(); }, ATUALIZAR_MS);
    const aoVoltar = () => void carregar();
    window.addEventListener("focus", aoVoltar);
    return () => { window.clearInterval(id); window.removeEventListener("focus", aoVoltar); };
  }, [carregar]);

  const tocarMesa = (mesa: MesaNoMapa) => {
    const comPedido = mesa.comandas.filter((c) => c.pedidoId);
    if (comPedido.length === 1) aoAbrirConta(comPedido[0].pedidoId!);
    else if (comPedido.length > 1) setEscolha(mesa);
    else if (podeVender) void abrir(mesa);
  };

  if (!mapa) return erro ? <Alert tone="error">{erro}</Alert> : <p className="pdv-muted">Carregando mesas…</p>;

  const livres = mapa.mesas.filter((m) => m.status === "LIVRE").length;
  return (
    <section className="pdv-mapa" aria-labelledby="pdv-mapa-titulo">
      <div className="pdv-mapa-topo">
        <div>
          <h1 id="pdv-mapa-titulo">Mesas</h1>
          <p className="pdv-muted">{livres} livre{livres === 1 ? "" : "s"} de {mapa.mesas.length}</p>
        </div>
        <div className="pdv-acoes">
          <Button variant="secondary" size="sm" leadingIcon={<RefreshCw size={14} aria-hidden />} onClick={() => void carregar()}>Atualizar</Button>
          {podeVender && <Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={() => void abrir(null)} disabled={ocupado}>Comanda de balcão</Button>}
        </div>
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}

      {mapa.mesas.length === 0
        ? <EmptyState title="Nenhuma mesa cadastrada" description="Cadastre as mesas em PDV › Cadastros. Enquanto isso, use a comanda de balcão." />
        : (
          <ul className="pdv-mesas">
            {mapa.mesas.map((mesa) => {
              const total = mesa.comandas.reduce((s, c) => s + centavos(c.total), 0);
              const desde = mesa.comandas[0]?.abertaEm;
              const pessoas = mesa.comandas.reduce((s, c) => s + c.pessoas, 0);
              const dividida = mesa.comandas.find((c) => c.divisao)?.divisao;
              return (
                <li key={mesa.id}>
                  <button type="button" className={`pdv-mesa pdv-mesa-${mesa.status.toLowerCase()}`} onClick={() => tocarMesa(mesa)}
                    disabled={mesa.status === "LIVRE" && (!podeVender || ocupado)}
                    aria-label={`Mesa ${mesa.numero}${mesa.nome ? ` (${mesa.nome})` : ""}: ${dividida ? rotuloDaDivisao(dividida) : STATUS[mesa.status]}${mesa.status !== "LIVRE" ? `, ${reais(total)}` : ""}`}>
                    <span className="pdv-mesa-numero">{mesa.numero}</span>
                    <span className="pdv-mesa-status">{dividida ? rotuloDaDivisao(dividida) : STATUS[mesa.status]}</span>
                    {mesa.status !== "LIVRE" && (
                      <>
                        <strong className="pdv-mesa-total">{reais(total)}</strong>
                        <span className="pdv-mesa-meta"><Users size={12} aria-hidden /> {pessoas} · {desde ? minutosDesde(desde) : ""}</span>
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

      {mapa.avulsas.length > 0 && (
        <>
          <h2 className="pdv-subtitulo">Comandas de balcão</h2>
          <ul className="pdv-mesas">
            {mapa.avulsas.map((c) => <li key={c.id}><CartaoDaComanda comanda={c} aoAbrir={aoAbrirConta} /></li>)}
          </ul>
        </>
      )}

      <Dialog open={escolha !== null} onOpenChange={(a) => !a && setEscolha(null)} title={`Mesa ${escolha?.numero ?? ""}`} description="Esta mesa tem mais de uma comanda aberta." size="sm">
        <ul className="pdv-lista-simples">
          {escolha?.comandas.map((c) => <li key={c.id}><CartaoDaComanda comanda={c} aoAbrir={(id) => { setEscolha(null); aoAbrirConta(id); }} /></li>)}
        </ul>
        {podeVender && escolha && <Button variant="secondary" disabled={ocupado} onClick={() => { const mesa = escolha; setEscolha(null); void abrir(mesa); }}>Abrir outra comanda nesta mesa</Button>}
      </Dialog>
    </section>
  );
}

function CartaoDaComanda({ comanda, aoAbrir }: { comanda: ComandaNoMapa; aoAbrir: (pedidoId: string) => void }) {
  return (
    <button type="button" className={`pdv-mesa pdv-mesa-${comanda.status === "CONTA_PEDIDA" ? "conta_pedida" : "ocupada"}`} disabled={!comanda.pedidoId} onClick={() => comanda.pedidoId && aoAbrir(comanda.pedidoId)}>
      <span className="pdv-mesa-numero">#{comanda.numero}</span>
      <span className="pdv-mesa-status">
        {comanda.divisao ? rotuloDaDivisao(comanda.divisao) : comanda.aguardandoNota ? "Paga · esperando a nota" : `${comanda.itens} ${comanda.itens === 1 ? "item" : "itens"}`}
      </span>
      <strong className="pdv-mesa-total">{reais(comanda.total)}</strong>
      <span className="pdv-mesa-meta"><Users size={12} aria-hidden /> {comanda.pessoas} · {minutosDesde(comanda.abertaEm)}</span>
    </button>
  );
}

/** "Dividida · 1 de 3": quantas partes da conta já fecharam. */
export function rotuloDaDivisao(divisao: { partes: number; concluidas: number }) {
  return `Dividida · ${divisao.concluidas} de ${divisao.partes}`;
}
