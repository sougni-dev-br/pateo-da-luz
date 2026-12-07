import * as RadixDialog from "@radix-ui/react-dialog";
import { CheckCheck, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { listarAvisos, type Aviso } from "../../api/avisos";
import { linkInterno, resumoCurto, tempoRelativo } from "../../lib/avisos";
import { IconeDoAviso } from "./IconeDoAviso";
import "./avisos.css";

type Props = {
  total: number;
  /** Muda quando chega aviso novo. */
  chegadas: number;
  expandidoInicial: string | null;
  onFechar: () => void;
  onAbrir: (aviso: Aviso) => void;
  onLido: (aviso: Aviso) => void;
  onMarcarTodos: () => void;
};

const lido = (aviso: Aviso): Aviso => ({ ...aviso, readAt: aviso.readAt ?? new Date().toISOString() });

function useListaDeAvisos(chegadas: number) {
  const [itens, setItens] = useState<Aviso[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [falhou, setFalhou] = useState(false);
  const pedido = useRef(0);

  const chegadasAoAbrir = useRef(chegadas);

  const carregar = useCallback(async (apos: string | null, automatica = false) => {
    const numero = ++pedido.current;
    setCarregando(true);
    setFalhou(false);
    try {
      const pagina = await listarAvisos(apos, { automatica });
      if (numero !== pedido.current) return;
      setItens((anteriores) => apos ? [...anteriores, ...pagina.itens] : pagina.itens);
      setCursor(pagina.proximoCursor);
    } catch {
      if (numero === pedido.current) setFalhou(true);
    } finally {
      if (numero === pedido.current) setCarregando(false);
    }
  }, []);

  // Abrir o painel é ação do usuário; recarregar porque chegou aviso, não.
  useEffect(() => { void carregar(null, chegadas !== chegadasAoAbrir.current); }, [carregar, chegadas]);

  return { itens, setItens, cursor, carregando, falhou, carregar };
}

type ItemProps = { aviso: Aviso; expandido: boolean; onClicar: () => void; onExpandir: () => void };

function ItemDeAviso({ aviso, expandido, onClicar, onExpandir }: ItemProps) {
  const resumo = resumoCurto(aviso.body);
  const temLink = linkInterno(aviso.link) !== null;
  return (
    <li className={aviso.readAt ? "avisos-item" : "avisos-item avisos-item-novo"}>
      <button type="button" className="avisos-item-corpo" onClick={onClicar} aria-expanded={temLink ? undefined : expandido}>
        <IconeDoAviso tipo={aviso.type} />
        <span className="avisos-item-textos">
          <strong>{aviso.title}</strong>
          <span className={expandido ? "avisos-texto-inteiro" : undefined}>{expandido ? aviso.body : resumo}</span>
          <small>
            <time dateTime={aviso.createdAt}>{tempoRelativo(aviso.createdAt)}</time>
            {" · "}
            {aviso.readAt ? "Lido" : "Não lido"}
          </small>
        </span>
      </button>
      {temLink && resumo !== aviso.body && (
        <button type="button" className="avisos-ler-tudo" onClick={onExpandir}>
          {expandido ? "Recolher" : "Ler tudo"}
        </button>
      )}
    </li>
  );
}

export function PainelDeAvisos({ total, chegadas, expandidoInicial, onFechar, onAbrir, onLido, onMarcarTodos }: Props) {
  const { itens, setItens, cursor, carregando, falhou, carregar } = useListaDeAvisos(chegadas);
  const [expandido, setExpandido] = useState(expandidoInicial);
  const focoAnterior = useRef(document.activeElement as HTMLElement | null);

  // Quem chega expandido já foi marcado como lido por quem mandou abrir.
  useEffect(() => {
    setExpandido(expandidoInicial);
    if (expandidoInicial) setItens((anteriores) => anteriores.map((item) => item.id === expandidoInicial ? lido(item) : item));
  }, [expandidoInicial, setItens]);

  function marcar(aviso: Aviso) {
    onLido(aviso);
    setItens((anteriores) => anteriores.map((item) => item.id === aviso.id ? lido(item) : item));
  }

  function clicar(aviso: Aviso) {
    if (linkInterno(aviso.link)) {
      onAbrir(aviso);
      return;
    }
    setExpandido((atual) => atual === aviso.id ? null : aviso.id);
    marcar(aviso);
  }

  function marcarTodos() {
    onMarcarTodos();
    setItens((anteriores) => anteriores.map(lido));
  }

  return (
    <RadixDialog.Root open onOpenChange={(aberto) => { if (!aberto) onFechar(); }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="avisos-painel-fundo" />
        <RadixDialog.Content
          className="avisos-painel"
          aria-describedby={undefined}
          onOpenAutoFocus={(evento) => {
            evento.preventDefault();
            (evento.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={(evento) => {
            evento.preventDefault();
            // Se outro diálogo já pegou o foco (aviso de inatividade), não o tiramos de lá.
            const focoLivre = !document.activeElement || document.activeElement === document.body;
            if (focoLivre && focoAnterior.current?.isConnected) focoAnterior.current.focus();
          }}
        >
          <header className="avisos-painel-topo">
            <RadixDialog.Title className="avisos-painel-titulo">Avisos</RadixDialog.Title>
            <button type="button" className="avisos-marcar-todos" onClick={marcarTodos} disabled={total === 0}>
              <CheckCheck size={15} aria-hidden />
              Marcar todas como lidas
            </button>
            <RadixDialog.Close className="avisos-fechar" aria-label="Fechar avisos">
              <X size={18} aria-hidden />
            </RadixDialog.Close>
          </header>
          <div className="avisos-painel-lista">
            {itens.length > 0 && (
              <ul>
                {itens.map((aviso) => (
                  <ItemDeAviso
                    key={aviso.id}
                    aviso={aviso}
                    expandido={expandido === aviso.id}
                    onClicar={() => clicar(aviso)}
                    onExpandir={() => { setExpandido((atual) => atual === aviso.id ? null : aviso.id); }}
                  />
                ))}
              </ul>
            )}
            {carregando && <p className="avisos-estado" role="status">Carregando avisos…</p>}
            {falhou && (
              <p className="avisos-estado" role="alert">
                Não foi possível carregar os avisos.{" "}
                <button type="button" className="avisos-ler-tudo" onClick={() => void carregar(itens.length > 0 ? cursor : null)}>
                  Tentar novamente
                </button>
              </p>
            )}
            {!carregando && !falhou && itens.length === 0 && <p className="avisos-estado">Nenhum aviso por aqui.</p>}
            {!carregando && !falhou && cursor && (
              <button type="button" className="avisos-mais" onClick={() => void carregar(cursor)}>Carregar mais</button>
            )}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
