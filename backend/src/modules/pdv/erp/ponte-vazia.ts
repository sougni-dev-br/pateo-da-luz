// A ponte sem ERP: o PDV no servidor da loja (A3) e os testes de "PDV sem ERP". Nada aqui lê ou grava fora do PDV.
// Não há conta do ERP, nem permissão do ERP, nem aviso no sino: cada resposta diz "não há ERP".
import type { PonteErp } from "./ponte.js";

export const SEM_ERP = "Sem ERP neste servidor.";

export const ponteVazia: PonteErp = {
  temErp: false,
  contaDaSessao: async () => null,
  usuario: async () => null,
  usuarios: async () => [],
  usuariosAtivos: async () => [],
  temPermissaoNoErp: async () => false,
  liberaRotaNoErp: async () => false,
  perfisDoErp: async () => [],
  permissoesDoErp: async () => null,
  categoriasAtivas: async () => [],
  categorias: async () => [],
  categoriaExiste: async () => false,
  // Ficha técnica e insumo são só um vínculo em texto com o ERP: sem ERP, não há o que conferir.
  pratoExiste: async () => true,
  produtoExiste: async () => true,
  auditarNoErp: async () => undefined,
  contarAuditoriaNoErp: async () => 0,
  avisoJaEnviado: async () => false,
  avisar: async () => false,
  enviarWhatsApp: async () => ({ ok: false, erro: SEM_ERP }),
};
