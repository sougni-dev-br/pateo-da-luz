// Os tipos de permissão do próprio PDV. Têm os mesmos valores das chaves de menu e das ações do ERP, para a tela e
// as regras de rota não mudarem; o PDV não importa os tipos do ERP (ver pdv/erp/ponte.ts).

export const CHAVES_PDV = ["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal"] as const;
export type ChavePdv = (typeof CHAVES_PDV)[number];

export const ACOES_PDV = ["view", "create", "edit", "delete", "approve", "admin"] as const;
export type AcaoPdv = (typeof ACOES_PDV)[number];
