// A ponte com o ERP (fase A1, docs/PDV_A1_SEPARACAO_PLANO.md §5): tudo o que o PDV ainda precisa do ERP passa por
// aqui. Dentro do ERP vale `ponte-erp`; no servidor da loja (A3), sem ERP, vale `ponte-vazia`. Nenhum outro arquivo
// de pdv/ importa de security/, avisos/ ou notifications/, nem lê tabelas do ERP (o teste de fronteira garante).
import type { Prisma } from "@prisma/client";

import type { ChavePdv, MapaDePermissoes } from "../permissoes.js";
import { ponteErp } from "./ponte-erp.js";

/** Pessoa do ERP como o PDV a vê: só o que a grade, os nomes e as regras usam. */
export type UsuarioErp = { id: string; nome: string; ativo: boolean };
export type CategoriaErp = { id: string; nome: string };
/** Nome mostrado quando a ponte não devolve a categoria de um produto. */
export const SEM_CATEGORIA = "Sem categoria";

/** O mesmo registro que o ERP grava no AuditLog. */
export type RegistroDeAuditoria = {
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
};

/** Cliente do banco (ou da transação) em que a auditoria é gravada. */
export type EscritorDeAuditoria = Pick<Prisma.TransactionClient, "$executeRaw">;

export type AvisoDoPdv = { usuarioErpId: string; titulo: string; texto: string; link: string; modulo: ChavePdv; chave: string };

export type ResultadoDoEnvio = { ok: true } | { ok: false; erro: string };

/** Perfil do ERP (ADMIN, GESTAO_COMPLETA...) com o padrão dele nas chaves do PDV. `tudo`: o ERP dá tudo a esse perfil. */
export type PerfilErp = { perfil: string; tudo: boolean; permissoes: MapaDePermissoes };

export type ContaDaSessao = { id: string; deveTrocarSenha: boolean };

export interface PonteErp {
  /** false só na ponte vazia: não há ERP para consultar nem para avisar. */
  readonly temErp: boolean;
  /** A conta logada no ERP pela requisição, ou null. `deveTrocarSenha`: o ERP exige trocar a senha antes de continuar. */
  contaDaSessao(request: { headers: Record<string, unknown> }): Promise<ContaDaSessao | null>;
  usuario(id: string): Promise<UsuarioErp | null>;
  /** O usuário está ativo no ERP? Inexistente: false. Sem ERP: null (não decide nada). */
  usuarioAtivo(usuarioErpId: string): Promise<boolean | null>;
  /** Os usuários destes ids, em ordem de nome. `soAtivos` deixa de fora os desligados. */
  usuarios(ids: string[], opcoes?: { soAtivos?: boolean }): Promise<UsuarioErp[]>;
  /** Todos os usuários ativos, em ordem de nome. */
  usuariosAtivos(): Promise<UsuarioErp[]>;
  /**
   * Os perfis do ERP e o padrão de cada um nas chaves do PDV. Desde o PR (d) da A1 a permissão do PDV é do PDV:
   * estas duas só servem ao script de papéis e à conferência ERP × PDV.
   */
  perfisDoErp(): Promise<PerfilErp[]>;
  /** Perfil e permissão efetiva do ERP de um usuário, ativo ou não, nas chaves do PDV. Inexistente: null. */
  permissoesDoErp(usuarioErpId: string): Promise<{ perfil: string; permissoes: MapaDePermissoes } | null>;
  /** Categorias ativas do cardápio, na ordem do ERP (ordem de exibição e nome). */
  categoriasAtivas(): Promise<CategoriaErp[]>;
  /** As categorias destes ids, ativas ou não, em ordem de nome. */
  categorias(ids: string[]): Promise<CategoriaErp[]>;
  categoriaExiste(id: string): Promise<boolean>;
  pratoExiste(id: string): Promise<boolean>;
  produtoExiste(id: string): Promise<boolean>;
  /** Grava no AuditLog do ERP; com `db`, na mesma transação da ação. */
  auditarNoErp(registro: RegistroDeAuditoria, db?: EscritorDeAuditoria): Promise<void>;
  contarAuditoriaNoErp(acao: string, janela: { gte: Date; lte: Date }): Promise<number>;
  avisoJaEnviado(chave: string): Promise<boolean>;
  /** Aviso no sino do ERP. false quando a conta está desligada ou não existe. */
  avisar(aviso: AvisoDoPdv): Promise<boolean>;
  enviarWhatsApp(destino: string, texto: string): Promise<ResultadoDoEnvio>;
}

let atual: PonteErp = ponteErp;

/** A ponte em uso. */
export const ponte = (): PonteErp => atual;

/** Troca a ponte (servidor da loja e testes). Sem argumento, volta à ponte do ERP. */
export function usarPonte(outra?: PonteErp) {
  atual = outra ?? ponteErp;
}
