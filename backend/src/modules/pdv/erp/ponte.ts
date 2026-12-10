// A ponte com o ERP (fase A1, docs/PDV_A1_SEPARACAO_PLANO.md §5): tudo o que o PDV ainda precisa do ERP passa por
// aqui. Dentro do ERP vale `ponte-erp`; no servidor da loja (A3), sem ERP, vale `ponte-vazia`. Nenhum outro arquivo
// de pdv/ importa de security/, avisos/ ou notifications/, nem lê tabelas do ERP (o teste de fronteira garante).
import type { ChavePdv, MapaDePermissoes } from "../permissoes.js";

/** Pessoa do ERP como o PDV a vê: só o que a grade, os nomes e as regras usam. */
export type UsuarioErp = { id: string; nome: string; ativo: boolean };
/** Empresa do cadastro do ERP, com o que preenche o emitente da NFC-e (A1 (g)). Os nomes são os do ERP. */
export type EmpresaErp = {
  id: string; tradeName: string; legalName: string; cnpj: string; stateRegistration: string | null; phone: string | null;
  zipCode: string | null; address: string | null; addressNumber: string | null; addressComplement: string | null;
  neighborhood: string | null; city: string | null; state: string | null;
};
/** Nome mostrado quando a ponte não devolve a categoria de um produto. */
export const SEM_CATEGORIA = "Sem categoria";

/** O mesmo registro que o ERP grava no AuditLog. `id`: o da linha da PdvAuditoria (D-A1-13). */
export type RegistroDeAuditoria = {
  id: string;
  /** Quando a ação aconteceu: a cópia atrasada (nova tentativa) mantém a hora da ação. */
  em: Date;
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
};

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
  /** Empresas ativas do cadastro do ERP, em ordem de nome fantasia: a escolha do emitente fiscal. */
  empresasAtivas(): Promise<EmpresaErp[]>;
  /** A empresa existe e está ativa no ERP? Sem ERP: null (não decide nada). */
  empresaAtiva(id: string): Promise<boolean | null>;
  pratoExiste(id: string): Promise<boolean>;
  produtoExiste(id: string): Promise<boolean>;
  /** Cópia no AuditLog do ERP, com o id da PdvAuditoria. Repetir a mesma cópia não grava duas linhas. */
  auditarNoErp(registro: RegistroDeAuditoria): Promise<void>;
  avisoJaEnviado(chave: string): Promise<boolean>;
  /** Aviso no sino do ERP. false quando a conta está desligada ou não existe. */
  avisar(aviso: AvisoDoPdv): Promise<boolean>;
  enviarWhatsApp(destino: string, texto: string): Promise<ResultadoDoEnvio>;
}

let atual: PonteErp | null = null;

/**
 * A ponte em uso. Quem monta o servidor a registra (app.ts: a do ERP; loja-app.ts: a vazia). Sem registro é erro, e
 * não a ponte vazia: o ERP rodaria sem empresa no emitente e sem cópia no AuditLog, sem nenhum aviso.
 */
export function ponte(): PonteErp {
  if (!atual) throw new Error("Ponte do PDV não registrada: chame usarPonte() ao montar o servidor.");
  return atual;
}

/** Registra a ponte (na subida do servidor e nos testes). null desfaz o registro. */
export function usarPonte(outra: PonteErp | null) {
  atual = outra;
}
