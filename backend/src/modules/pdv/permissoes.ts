// Permissões do próprio PDV. Chaves e ações têm os mesmos valores das do ERP, para a tela e as regras de rota não
// mudarem; o PDV não importa os tipos do ERP (ver pdv/erp/ponte.ts). A conta copia a regra do ERP
// (security/menu-permissions.ts, `combinarPermissoes` e `normalizePermission`): o teste de equivalência confere.

export const CHAVES_PDV = ["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal"] as const;
export type ChavePdv = (typeof CHAVES_PDV)[number];

export const ACOES_PDV = ["view", "create", "edit", "delete", "approve", "admin"] as const;
export type AcaoPdv = (typeof ACOES_PDV)[number];

export type Acoes = Record<AcaoPdv, boolean>;
export type MapaDePermissoes = Record<ChavePdv, Acoes>;
export type PapelParaCalculo = { tudo: boolean; permissoes: Partial<Record<ChavePdv, Acoes>> };

const nenhuma = (): Acoes => ({ view: false, create: false, edit: false, delete: false, approve: false, admin: false });
const todas = (): Acoes => ({ view: true, create: true, edit: true, delete: true, approve: true, admin: true });

/** `administrar` dá tudo; qualquer ação dá `ver`; sem `ver` não há ação. */
export function normalizar(acoes: Partial<Acoes> | null | undefined): Acoes {
  const base: Acoes = { ...nenhuma(), ...Object.fromEntries(ACOES_PDV.map((a) => [a, Boolean(acoes?.[a])])) };
  if (base.admin) return todas();
  const algumaAcao = base.create || base.edit || base.delete || base.approve;
  const ver = base.view || algumaAcao;
  return ver ? { ...base, view: true } : nenhuma();
}

/**
 * O que a pessoa pode, chave por chave. Papel com `tudo` tem tudo e ignora o ajuste; senão vale o ajuste individual
 * (ajuste zerado bloqueia), depois o papel; sem os dois, nada.
 */
export function permissoesEfetivas(papel: PapelParaCalculo | null, ajustes: Partial<Record<ChavePdv, Acoes>>): MapaDePermissoes {
  return Object.fromEntries(CHAVES_PDV.map((chave) => [
    chave,
    papel?.tudo ? todas() : normalizar(ajustes[chave] ?? papel?.permissoes[chave] ?? nenhuma()),
  ])) as MapaDePermissoes;
}

export const mesmasAcoes = (a: Acoes, b: Acoes) => ACOES_PDV.every((acao) => a[acao] === b[acao]);

/** Colunas das tabelas de permissão do PDV (ver, criar, ...) ↔ ações. */
export type LinhaDePermissao = { ver: boolean; criar: boolean; editar: boolean; excluir: boolean; aprovar: boolean; administrar: boolean };

export const acoesDaLinha = (l: LinhaDePermissao): Acoes => ({
  view: l.ver, create: l.criar, edit: l.editar, delete: l.excluir, approve: l.aprovar, admin: l.administrar,
});

export const linhaDasAcoes = (a: Acoes): LinhaDePermissao => ({
  ver: a.view, criar: a.create, editar: a.edit, excluir: a.delete, aprovar: a.approve, administrar: a.admin,
});
