import { Plus, RefreshCw, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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
  const [abrindo, setAbrindo] = useState<{ mesa: MesaNoMapa | null } | null>(null);
  const [escolha, setEscolha] = useState<MesaNoMapa | null>(null);
  const { erro, rodar } = useAcao();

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
    else if (podeVender) setAbrindo({ mesa });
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
          {podeVender && <Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={() => setAbrindo({ mesa: null })}>Comanda de balcão</Button>}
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
              return (
                <li key={mesa.id}>
                  <button type="button" className={`pdv-mesa pdv-mesa-${mesa.status.toLowerCase()}`} onClick={() => tocarMesa(mesa)}
                    disabled={mesa.status === "LIVRE" && !podeVender}
                    aria-label={`Mesa ${mesa.numero}${mesa.nome ? ` (${mesa.nome})` : ""}: ${STATUS[mesa.status]}${mesa.status !== "LIVRE" ? `, ${reais(total)}` : ""}`}>
                    <span className="pdv-mesa-numero">{mesa.numero}</span>
                    <span className="pdv-mesa-status">{STATUS[mesa.status]}</span>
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

      <AbrirComanda alvo={abrindo} sessaoId={sessaoId} aoFechar={() => setAbrindo(null)} aoAbrir={(id) => { setAbrindo(null); aoAbrirConta(id); }} />
      <Dialog open={escolha !== null} onOpenChange={(a) => !a && setEscolha(null)} title={`Mesa ${escolha?.numero ?? ""}`} description="Esta mesa tem mais de uma comanda aberta." size="sm">
        <ul className="pdv-lista-simples">
          {escolha?.comandas.map((c) => <li key={c.id}><CartaoDaComanda comanda={c} aoAbrir={(id) => { setEscolha(null); aoAbrirConta(id); }} /></li>)}
        </ul>
        {podeVender && escolha && <Button variant="secondary" onClick={() => { setAbrindo({ mesa: escolha }); setEscolha(null); }}>Abrir outra comanda nesta mesa</Button>}
      </Dialog>
    </section>
  );
}

function CartaoDaComanda({ comanda, aoAbrir }: { comanda: ComandaNoMapa; aoAbrir: (pedidoId: string) => void }) {
  return (
    <button type="button" className={`pdv-mesa pdv-mesa-${comanda.status === "CONTA_PEDIDA" ? "conta_pedida" : "ocupada"}`} disabled={!comanda.pedidoId} onClick={() => comanda.pedidoId && aoAbrir(comanda.pedidoId)}>
      <span className="pdv-mesa-numero">#{comanda.numero}</span>
      <span className="pdv-mesa-status">{comanda.aguardandoNota ? "Paga · esperando a nota" : `${comanda.itens} ${comanda.itens === 1 ? "item" : "itens"}`}</span>
      <strong className="pdv-mesa-total">{reais(comanda.total)}</strong>
      <span className="pdv-mesa-meta"><Users size={12} aria-hidden /> {comanda.pessoas} · {minutosDesde(comanda.abertaEm)}</span>
    </button>
  );
}

function AbrirComanda({ alvo, sessaoId, aoFechar, aoAbrir }: { alvo: { mesa: MesaNoMapa | null } | null; sessaoId: string; aoFechar: () => void; aoAbrir: (pedidoId: string) => void }) {
  const [pessoas, setPessoas] = useState(2);
  // O mesmo clientId enquanto o diálogo está aberto: clicar duas vezes não abre duas comandas.
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, rodar } = useAcao();
  useEffect(() => { if (alvo) { setClientId(novoClientId()); setPessoas(alvo.mesa?.capacidade ? Math.min(alvo.mesa.capacidade, 2) : 1); } }, [alvo]);

  const abrir = async () => {
    const pedido = await rodar(() => pdv.abrirComanda({ clientId, mesaId: alvo?.mesa?.id, pessoas, sessaoId }));
    if (pedido) aoAbrir(pedido.id);
  };
  const titulo = alvo?.mesa ? `Abrir a mesa ${alvo.mesa.numero}` : "Comanda de balcão";
  return (
    <Dialog open={alvo !== null} onOpenChange={(a) => !a && aoFechar()} title={titulo} size="sm">
      <div className="pdv-form">
        <div className="pdv-campo">
          <span id="pdv-pessoas">Pessoas</span>
          <div className="pdv-contador" role="group" aria-labelledby="pdv-pessoas">
            <button type="button" aria-label="Menos uma pessoa" onClick={() => setPessoas((p) => Math.max(1, p - 1))}>−</button>
            <output aria-live="polite">{pessoas}</output>
            <button type="button" aria-label="Mais uma pessoa" onClick={() => setPessoas((p) => Math.min(99, p + 1))}>+</button>
          </div>
        </div>
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes">
          <Button variant="secondary" onClick={aoFechar}>Cancelar</Button>
          <Button onClick={() => void abrir()} disabled={ocupado} autoFocus>{ocupado ? "Abrindo…" : "Abrir e lançar"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
