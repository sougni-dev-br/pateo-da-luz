import { useCallback, useEffect, useRef, useState } from "react";
import { historicoDeComunicados, type ComunicadoPublicado } from "../../api/avisos";
import { StatusBadge, type StatusTone } from "../../design-system";
import { NOME_DA_PRIORIDADE } from "./comunicadoForm";

const TOM: Record<ComunicadoPublicado["priority"], StatusTone> = { NORMAL: "neutral", HIGHLIGHT: "warning", CRITICAL: "danger" };

const dataEHora = (instante: string) =>
  new Date(instante).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Comunicado({ item }: { item: ComunicadoPublicado }) {
  const parte = item.total > 0 ? Math.round((item.lidos / item.total) * 100) : 0;
  const vencido = item.expiresAt !== null && new Date(item.expiresAt).getTime() <= Date.now();
  return (
    <li className="comunicados-item">
      <div className="comunicados-item-topo">
        <strong>{item.title}</strong>
        <StatusBadge tone={TOM[item.priority]}>{NOME_DA_PRIORIDADE[item.priority]}</StatusBadge>
      </div>
      <p>{item.body}</p>
      <small>
        {dataEHora(item.createdAt)}
        {item.link ? ` · abre ${item.link}` : ""}
        {item.expiresAt ? ` · ${vencido ? "venceu" : "vale até"} ${dataEHora(item.expiresAt)}` : ""}
      </small>
      <div className="comunicados-leitura">
        <span className="comunicados-barra" aria-hidden><span style={{ width: `${parte}%` }} /></span>
        <span>{item.lidos} de {item.total} {item.total === 1 ? "leu" : "leram"}</span>
      </div>
    </li>
  );
}

/** `versao` muda quando um comunicado é publicado. */
export function HistoricoDeComunicados({ versao }: { versao: number }) {
  const [itens, setItens] = useState<ComunicadoPublicado[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [falhou, setFalhou] = useState(false);
  const pedido = useRef(0);

  const carregar = useCallback(async (apos: string | null) => {
    const numero = ++pedido.current;
    setCarregando(true);
    setFalhou(false);
    try {
      const pagina = await historicoDeComunicados(apos);
      if (numero !== pedido.current) return;
      setItens((anteriores) => apos ? [...anteriores, ...pagina.itens] : pagina.itens);
      setCursor(pagina.proximoCursor);
    } catch {
      if (numero === pedido.current) setFalhou(true);
    } finally {
      if (numero === pedido.current) setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(null); }, [carregar, versao]);

  return (
    <section className="comunicados-painel" aria-labelledby="comunicados-historico">
      <div className="comunicados-item-topo">
        <h2 id="comunicados-historico">Enviados</h2>
        <button type="button" className="avisos-ler-tudo" onClick={() => void carregar(null)} disabled={carregando}>Atualizar</button>
      </div>
      {itens.length > 0 && <ul className="comunicados-lista">{itens.map((item) => <Comunicado key={item.id} item={item} />)}</ul>}
      {carregando && <p className="comunicados-nota" role="status">Carregando…</p>}
      {falhou && <p className="comunicados-nota" role="alert">Não foi possível carregar os comunicados. Use “Atualizar”.</p>}
      {!carregando && !falhou && itens.length === 0 && <p className="comunicados-nota">Nenhum comunicado enviado ainda.</p>}
      {!carregando && !falhou && cursor && <button type="button" className="avisos-mais" onClick={() => void carregar(cursor)}>Carregar mais</button>}
    </section>
  );
}
