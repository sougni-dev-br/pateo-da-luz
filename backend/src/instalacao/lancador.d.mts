export function lerArquivoDeEnv(texto: string): Record<string, string>;
export function caminhosDaVersao(raiz: string, textoDoPonteiro: string, existe?: (caminho: string) => boolean, plataforma?: string, entrada?: string): { versao: string; pasta: string; programa: string; node: string | null };
export function ambienteDoPrograma(arquivo: Record<string, string>, atual: Record<string, string | undefined>, pastaDaVersao?: string, instalacao?: Record<string, string>): Record<string, string | undefined>;
