// Formato único dos itens do Calendário. Cada fonte tem um adaptador que lê o dado na origem:
// nada é copiado nem alterado nos outros módulos.
import type { MenuId } from "../../security/menu-permissions.js";

export const CAMADAS = ["anotacoes", "datas", "eventos", "folgas", "reservas", "prazos"] as const;
export type Camada = (typeof CAMADAS)[number];

export type Turno = "ALMOCO" | "HAPPY_HOUR" | "JANTAR" | "DIA_TODO";

export type Item = {
  id: string;
  origem: Camada;
  tipo: "anotacao" | "feriado" | "data" | "evento_externo" | "folga" | "ferias" | "ausencia" | "reserva" | "evento_fechado" | "prazo";
  titulo: string;
  /** Texto local "AAAA-MM-DD" ou "AAAA-MM-DDTHH:MM"; nunca um instante em UTC. */
  inicio: string;
  fim: string;
  diaInteiro: boolean;
  turno: Turno;
  /** Código do ambiente: é o que os cruzamentos comparam. */
  ambiente: string | null;
  ambienteNome?: string | null;
  pessoas: number | null;
  status: string | null;
  cor: string;
  prioridade: "NORMAL" | "IMPORTANTE" | "URGENTE";
  linkOrigem: string | null;
  /** Não pode ir para o Modo Lousa. */
  sensivel: boolean;
  /** Anotação de categoria que fecha o dia ou bloqueia um ambiente. */
  efeito?: "NENHUM" | "DIA_FECHADO" | "BLOQUEIO_AMBIENTE";
  /** Quem vê a anotação. As outras fontes não têm. */
  visibilidade?: "PUBLICA" | "GRUPO" | "PRIVADA";
  /** Anotação criada por quem está consultando. */
  minha?: boolean;
  /** Evento fechado que ocupa o ambiente inteiro. */
  bloqueiaAmbiente?: boolean;
  /** Reserva com evento: `status` leva a etapa comercial e a situação da reserva fica aqui. */
  situacaoDaReserva?: string;
  /** Prazo: com quantos dias de antecedência vira alerta. */
  avisoDias?: number;
};

export type PrevisaoDoDia = { data: string; almoco: number; tamanho: string; poucaBase: boolean };

export type Periodo = { inicio: string; fim: string };

/** O usuário da consulta pode ver este módulo? */
export type Pode = (menu: MenuId) => boolean;

/** Quem consulta. Sem contexto (a TV), o adaptador devolve só o que é público e o mínimo. */
export type Contexto = {
  usuarioId: string | null;
  pode?: Pode;
  /** A TV não mostra previsão de almoço: poupa o histórico que ela exige. */
  semPrevisao?: boolean;
};

/** Porte do buffet marcado no cabeçalho da data na Escala. */
export type PorteDoDia = { data: string; tamanho: "PEQUENO" | "MEDIO" | "GRANDE" };

export type Carga = { itens: Item[]; previsao?: PrevisaoDoDia[]; porte?: PorteDoDia[] };

export type Adaptador = {
  camada: Camada;
  /** Módulo de origem cuja permissão de ver é exigida; null quando basta ver o Calendário. */
  permissao: MenuId | null;
  /** Preenchido quando a fonte ainda não existe no sistema. */
  indisponivel?: string;
  /** O que a camada carregada deixou de fora, para a tela dizer. */
  ressalva?(pode: Pode): string | undefined;
  carregar(periodo: Periodo, contexto?: Contexto): Promise<Carga>;
};

export const comHora = (data: string, hora: string | null) => (hora ? `${data}T${hora}` : data);
