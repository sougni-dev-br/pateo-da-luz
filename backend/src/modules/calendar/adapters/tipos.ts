// Formato único dos itens do Calendário. Cada fonte tem um adaptador que lê o dado na origem:
// nada é copiado nem alterado nos outros módulos.
import type { MenuId } from "../../security/menu-permissions.js";

export const CAMADAS = ["anotacoes", "datas", "eventos", "folgas", "reservas", "prazos"] as const;
export type Camada = (typeof CAMADAS)[number];

export type Turno = "ALMOCO" | "HAPPY_HOUR" | "JANTAR" | "DIA_TODO";

export type Item = {
  id: string;
  origem: Camada;
  tipo: "anotacao" | "feriado" | "data" | "evento_externo" | "folga" | "ferias" | "ausencia" | "reserva" | "evento_fechado";
  titulo: string;
  /** Texto local "AAAA-MM-DD" ou "AAAA-MM-DDTHH:MM"; nunca um instante em UTC. */
  inicio: string;
  fim: string;
  diaInteiro: boolean;
  turno: Turno;
  ambiente: string | null;
  pessoas: number | null;
  status: string | null;
  cor: string;
  prioridade: "NORMAL" | "IMPORTANTE" | "URGENTE";
  linkOrigem: string | null;
  /** Não pode ir para o Modo Lousa. */
  sensivel: boolean;
  /** Título que o Modo Lousa usa no lugar do original, quando este pode identificar um cliente. */
  tituloNaLousa?: string;
  /** Anotação de categoria que fecha o dia ou bloqueia um ambiente. */
  efeito?: "NENHUM" | "DIA_FECHADO" | "BLOQUEIO_AMBIENTE";
  /** Quem vê a anotação. As outras fontes não têm. */
  visibilidade?: "PUBLICA" | "GRUPO" | "PRIVADA";
  /** Anotação criada por quem está consultando. */
  minha?: boolean;
  /** Evento fechado que ocupa o ambiente inteiro. */
  bloqueiaAmbiente?: boolean;
};

export type PrevisaoDoDia = { data: string; almoco: number; tamanho: string; poucaBase: boolean };

export type Periodo = { inicio: string; fim: string };

/** Quem consulta. Sem contexto (a TV), o adaptador devolve só o que é público. */
export type Contexto = { usuarioId: string | null };

/** Porte do buffet marcado no cabeçalho da data na Escala. */
export type PorteDoDia = { data: string; tamanho: "PEQUENO" | "MEDIO" | "GRANDE" };

export type Carga = { itens: Item[]; previsao?: PrevisaoDoDia[]; porte?: PorteDoDia[] };

export type Adaptador = {
  camada: Camada;
  /** Módulo de origem cuja permissão de ver é exigida; null quando basta ver o Calendário. */
  permissao: MenuId | null;
  /** Preenchido quando a fonte ainda não existe no sistema. */
  indisponivel?: string;
  carregar(periodo: Periodo, contexto?: Contexto): Promise<Carga>;
};

export const comHora = (data: string, hora: string | null) => (hora ? `${data}T${hora}` : data);
