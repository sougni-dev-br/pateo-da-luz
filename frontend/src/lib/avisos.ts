// Lógica pura dos avisos ao usuário: textos de tempo e contador, links e selo "NOVO".

const MINUTO = 60;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;
const DIAS_RELATIVOS = 30;
const MAXIMO_NO_SELO = 99;
const TAMANHO_DO_RESUMO = 140;
const PREFIXO_DE_MODULO = "/modulo/";

export function tempoRelativo(instante: string, agora: Date = new Date()): string {
  const data = new Date(instante);
  const segundos = Math.floor((agora.getTime() - data.getTime()) / 1000);
  if (segundos < MINUTO) return "agora";
  if (segundos < HORA) return `há ${Math.floor(segundos / MINUTO)} min`;
  if (segundos < DIA) return `há ${Math.floor(segundos / HORA)} h`;
  const dias = Math.floor(segundos / DIA);
  if (dias === 1) return "ontem";
  if (dias < DIAS_RELATIVOS) return `há ${dias} dias`;
  return data.toLocaleDateString("pt-BR");
}

export function textoDoSelo(total: number): string | null {
  if (total <= 0) return null;
  return total > MAXIMO_NO_SELO ? `${MAXIMO_NO_SELO}+` : String(total);
}

export function tituloDaAba(total: number): string | null {
  const selo = textoDoSelo(total);
  return selo ? `(${selo}) Pateo da Luz` : null;
}

export function resumoCurto(texto: string): string {
  const limpo = texto.replace(/\s+/g, " ").trim();
  if (limpo.length <= TAMANHO_DO_RESUMO) return limpo;
  const corte = limpo.slice(0, TAMANHO_DO_RESUMO);
  const ultimoEspaco = corte.lastIndexOf(" ");
  return `${(ultimoEspaco > 0 ? corte.slice(0, ultimoEspaco) : corte).trimEnd()}…`;
}

/** O que a lógica precisa saber de cada tela do menu (o mapa de telas é do App). */
export type TelaDoMenu = {
  id: string;
  path: string;
  showInSidebar: boolean;
  permissionId?: string;
  permissionAnyOf?: readonly string[];
};

/** A tela que representa um módulo do catálogo de permissões do servidor. */
function telaDoModulo(chave: string, telas: readonly TelaDoMenu[]) {
  return telas.find((tela) => tela.id === chave)
    ?? telas.find((tela) => tela.showInSidebar && tela.permissionId === chave)
    ?? telas.find((tela) => tela.permissionAnyOf?.includes(chave))
    ?? null;
}

/** Só caminho do próprio sistema: "//dominio" e "/\dominio" o navegador trata como outro site. */
export function linkInterno(link: string | null | undefined): string | null {
  return link && /^\/(?![/\\])[^\s\\]*$/.test(link) ? link : null;
}

export function destinoDoLink(link: string | null | undefined, telas: readonly TelaDoMenu[]): string | null {
  const interno = linkInterno(link);
  if (!interno?.startsWith(PREFIXO_DE_MODULO)) return interno;
  return telaDoModulo(interno.slice(PREFIXO_DE_MODULO.length), telas)?.path ?? null;
}

/** Itens do menu que recebem o selo "NOVO". */
export function secoesComSelo(chaves: readonly string[], telas: readonly TelaDoMenu[]): Set<string> {
  return new Set(chaves.flatMap((chave) => telaDoModulo(chave, telas)?.id ?? []));
}

/** Módulos com selo que a tela aberta atende: abrir a tela é o primeiro acesso. */
export function selosDaSecao(tela: TelaDoMenu, chaves: readonly string[]): string[] {
  const atendidos = tela.permissionAnyOf ?? [tela.id, tela.permissionId];
  return chaves.filter((chave) => atendidos.includes(chave));
}
