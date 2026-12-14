// O texto de um erro para o REGISTRO do atualizador (atualizador.log), nunca para a tela: a tela só recebe as frases
// fixas de `troca.ts`. A senha do banco já sai mascarada por quem passa pelo `limpar` quando o erro vem de um programa.
export const descrever = (erro: unknown): string => String((erro as { message?: unknown } | null)?.message ?? erro);
