// Permissões do próprio PDV. Chaves e ações têm os mesmos valores das do ERP, para a tela e as regras de rota não
// mudarem; o PDV não importa os tipos do ERP (ver pdv/erp/ponte.ts). A conta copia a regra do ERP
// (security/menu-permissions.ts, `combinarPermissoes` e `normalizePermission`): o teste de equivalência confere.

export const CHAVES_PDV = ["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal", "pdv-relatorios"] as const;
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

// ── Regra de rota: qual chave e qual ação cada rota do PDV pede ───────────────────────────────────────────────────
// Cópia das regras do ERP para `/pdv` (security/menu-permissions.ts, `menuFromRequest` e `actionFromRequest`, com as
// regras gerais por método). O teste de equivalência confere as duas para toda rota registrada.

export type RegraDaRota = { chave: ChavePdv; acao: AcaoPdv };

/** Caminho como o ERP compara: minúsculo, sem barra repetida nem barra no fim. */
const normalizarCaminho = (caminho: string) => caminho.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";

function chaveDoCaminho(caminho: string): ChavePdv | null {
  if (/^\/pdv\/turno(\/|$)/.test(caminho)) return "pdv-turno";
  if (/^\/pdv\/cadastros(\/|$)/.test(caminho)) return "pdv-cadastros";
  if (/^\/pdv\/fiscal(\/|$)/.test(caminho)) return "pdv-fiscal";
  if (/^\/pdv\/supervisao(\/|$)/.test(caminho)) return "pdv-supervisao";
  if (/^\/pdv\/relatorios(\/|$)/.test(caminho)) return "pdv-relatorios";
  if (/^\/pdv(\/|$)/.test(caminho)) return "pdv";
  return null;
}

function acaoDoCaminho(caminho: string, metodo: string, chave: ChavePdv): AcaoPdv {
  const leitura = metodo === "GET" || metodo === "HEAD";
  // Cancelar e estornar são iniciados pelo operador; quem autoriza é o supervisor, conferido no serviço.
  if (chave === "pdv" && metodo === "POST" && /\/(cancelar|estornar)$/.test(caminho)) return "create";
  if (chave === "pdv-supervisao" && metodo === "POST") return "approve";
  if (chave === "pdv-turno" && metodo === "POST" && /^\/pdv\/turno\/[^/]+\/encerrar$/.test(caminho)) return "approve";
  if (chave === "pdv-turno" && metodo === "POST" && /^\/pdv\/turno\/caixas\/[^/]+\/conferir$/.test(caminho)) return "approve";
  if (chave === "pdv-turno" && metodo === "POST" && /^\/pdv\/turno\/([^/]+\/resumo\/reenviar|dia\/[^/]+\/resumo)$/.test(caminho)) return "approve";
  if (chave === "pdv-cadastros" && caminho === "/pdv/cadastros/configuracao" && !leitura) return "admin";
  if (chave === "pdv-cadastros" && /^\/pdv\/cadastros\/resumo(\/|$)/.test(caminho)) return "admin";
  if (chave === "pdv-fiscal" && /^\/pdv\/fiscal\/(notas\/[^/]+\/(xml|cancelar|cancelar-substituicao|ocorrencia)|exportacao)$/.test(caminho)) return "approve";
  if (chave === "pdv-fiscal" && !leitura) return /^\/pdv\/fiscal\/produtos(\/|$)/.test(caminho) ? "edit" : "admin";
  // Regras gerais do ERP que um caminho do PDV pode alcançar.
  if (caminho.endsWith("/qr") || caminho.endsWith("/logout") || caminho.endsWith("/restart")) return "admin";
  if (caminho.endsWith("/seed") || caminho.endsWith("/seed-test-menu") || caminho.endsWith("/sync-mock-only")) return "admin";
  if (caminho.endsWith("/close") || caminho.endsWith("/approve") || caminho.endsWith("/confirm") || caminho.endsWith("/lock")) return "approve";
  if (caminho.endsWith("/reopen") || caminho.endsWith("/unlock")) return "approve";
  if (caminho.endsWith("/restore") || caminho.endsWith("/reverse")) return "delete";
  if (caminho.endsWith("/cancel") || caminho.endsWith("/cancelar") || metodo === "DELETE") return "delete";
  if (leitura) return "view";
  if (metodo === "POST") return "create";
  if (metodo === "PUT" || metodo === "PATCH") return "edit";
  return "view";
}

/** A chave e a ação que a rota `/pdv/...` pede, ou null fora do PDV. */
export function regraDaRota(caminho: string, metodo: string): RegraDaRota | null {
  const normalizado = normalizarCaminho(caminho);
  const chave = chaveDoCaminho(normalizado);
  return chave ? { chave, acao: acaoDoCaminho(normalizado, metodo.toUpperCase(), chave) } : null;
}

/** A pessoa pode a ação nesta chave? Mesma conta do ERP (`hasModulePermission`) sobre o mapa já normalizado. */
export const pode = (mapa: MapaDePermissoes, chave: ChavePdv, acao: AcaoPdv) => Boolean(mapa[chave]?.[acao]);
