import { request } from "./client";
import type { UserRole } from "./client";

export type PrioridadeDoAviso = "NORMAL" | "HIGHLIGHT" | "CRITICAL";
export type TipoDoAviso =
  | "MODULE_RELEASED"
  | "PERMISSION_GRANTED"
  | "PERMISSION_REVOKED"
  | "PROFILE_CHANGED"
  | "ANNOUNCEMENT"
  | "DEADLINE";

export type Aviso = {
  id: string;
  type: TipoDoAviso;
  priority: PrioridadeDoAviso;
  title: string;
  body: string;
  link: string | null;
  moduleKey: string | null;
  createdAt: string;
  expiresAt: string | null;
  readAt: string | null;
  seenAt: string | null;
};

export type PaginaDeAvisos = { itens: Aviso[]; proximoCursor: string | null };
export type ResumoDeNaoLidos = {
  total: number;
  /** Data do não lido mais recente. Ausente em servidor anterior a este campo. */
  ultimoEm?: string | null;
  criticos: Aviso[];
  destaques: Aviso[];
};

export type DestinoDoComunicado =
  | { tipo: "todos" }
  | { tipo: "perfis"; perfis: UserRole[] }
  | { tipo: "usuarios"; userIds: string[] };

export type NovoComunicado = {
  title: string;
  body: string;
  link: string | null;
  priority: PrioridadeDoAviso;
  destino: DestinoDoComunicado;
  expiresAt: string | null;
  /** Identifica o envio, para um clique repetido não publicar duas vezes. */
  chave: string;
};

export type ComunicadoPublicado = {
  id: string;
  priority: PrioridadeDoAviso;
  title: string;
  body: string;
  link: string | null;
  createdAt: string;
  expiresAt: string | null;
  total: number;
  lidos: number;
};

export type DestinatarioPossivel = { id: string; name: string; role: UserRole };

const json = (method: string, corpo?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(corpo ?? {})
});

const comCursor = (caminho: string, cursor?: string | null) =>
  cursor ? `${caminho}?cursor=${encodeURIComponent(cursor)}` : caminho;

/** `automatica`: recarga que a tela faz sozinha e que não conta como atividade na sessão. */
export const listarAvisos = (cursor?: string | null, { automatica = false } = {}) => {
  const caminho = comCursor("/avisos", cursor);
  if (!automatica) return request<PaginaDeAvisos>(caminho);
  return request<PaginaDeAvisos>(`${caminho}${cursor ? "&" : "?"}automatica=1`);
};
export const contarNaoLidos = () => request<ResumoDeNaoLidos>("/avisos/unread-count");
export const marcarAvisoComoLido = (id: string) => request<{ ok: boolean }>(`/avisos/${encodeURIComponent(id)}/read`, json("PATCH"));
export const marcarTodosOsAvisos = () => request<{ lidos: number }>("/avisos/read-all", json("PATCH"));
export const marcarAvisoComoVisto = (id: string, dispensado = false) =>
  request<{ ok: boolean }>(`/avisos/${encodeURIComponent(id)}/seen`, json("PATCH", { dispensado }));
export const modulosComSelo = () => request<{ modulos: string[] }>("/avisos/modulos/new-badges");
export const registrarVisitaAoModulo = (chave: string) =>
  request<{ ok: boolean }>(`/avisos/modulos/${encodeURIComponent(chave)}/visit`, json("POST"));

export const historicoDeComunicados = (cursor?: string | null) =>
  request<{ itens: ComunicadoPublicado[]; proximoCursor: string | null }>(comCursor("/avisos/comunicados", cursor));
export const destinatariosDoComunicado = () => request<{ usuarios: DestinatarioPossivel[] }>("/avisos/comunicados/destinatarios");
export const publicarComunicado = (dados: NovoComunicado) =>
  request<{ id: string; destinatarios: number }>("/avisos/comunicados", json("POST", dados));
