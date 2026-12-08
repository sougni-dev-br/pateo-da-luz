// A ponte sem ERP: o PDV no servidor da loja (A3) e os testes de "PDV sem ERP". Nada aqui lê ou grava fora do PDV.
// Não há conta do ERP, nem permissão do ERP, nem aviso no sino: cada resposta diz "não há ERP".
import type { PonteErp } from "./ponte.js";

export const SEM_ERP = "Sem ERP neste servidor.";

export const ponteVazia: PonteErp = {
  temErp: false,
  contaDaSessao: async () => null,
  usuario: async () => null,
  usuarioAtivo: async () => null,
  usuarios: async () => [],
  usuariosAtivos: async () => [],
  perfisDoErp: async () => [],
  permissoesDoErp: async () => null,
  empresasAtivas: async () => [],
  empresaAtiva: async () => null,
  // Ficha técnica e insumo são só um vínculo em texto com o ERP: sem ERP, não há o que conferir.
  pratoExiste: async () => true,
  produtoExiste: async () => true,
  auditarNoErp: async () => undefined,
  avisoJaEnviado: async () => false,
  avisar: async () => false,
  enviarWhatsApp: async () => ({ ok: false, erro: SEM_ERP }),
};
