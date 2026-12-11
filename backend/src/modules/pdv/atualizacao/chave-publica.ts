/**
 * Chave que confere a assinatura das versões (docs/pdv/PLANO_ATUALIZACAO.md §4.2). Gravada por
 * `scripts/pdv/gerar-chave.ts`; a privada correspondente fica só com quem publica. Enquanto for `null`, a loja não
 * aceita atualização nenhuma.
 */
export const CHAVE_PUBLICA_DO_PDV: string | null = null;
