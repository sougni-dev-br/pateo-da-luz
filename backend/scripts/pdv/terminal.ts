// Pergunta no terminal sem mostrar a senha. Ela não vem de argumento nem de variável de ambiente, que ficam gravados.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

export function criarPerguntaDeSenha(aceitaEntradaRedirecionada: boolean) {
  // Sem terminal de verdade (Git Bash com mintty), o próprio terminal mostraria a senha digitada.
  if (!process.stdin.isTTY && !aceitaEntradaRedirecionada) {
    throw new Error("Rode no PowerShell ou no Prompt de Comando: aqui a senha apareceria na tela.");
  }
  let escondido = false;
  const saida = new Writable({
    write(parte, _codificacao, pronto) {
      if (!escondido) process.stdout.write(parte);
      pronto();
    },
  });
  const leitor = createInterface({ input: process.stdin, output: saida, terminal: Boolean(process.stdin.isTTY) });
  const linhas = leitor[Symbol.asyncIterator]();
  return {
    async perguntar(pergunta: string): Promise<string> {
      process.stdout.write(pergunta);
      escondido = true;
      const { value } = await linhas.next();
      escondido = false;
      process.stdout.write("\n");
      return (value as string | undefined) ?? "";
    },
    fechar: () => leitor.close(),
  };
}

/** `--nome valor` repetível; `--sinal` sozinho vira "sim". */
export function lerOpcoes(argumentos: string[]): Map<string, string[]> {
  const opcoes = new Map<string, string[]>();
  for (let i = 0; i < argumentos.length; i += 1) {
    if (!argumentos[i].startsWith("--")) throw new Error(`Não entendi "${argumentos[i]}".`);
    const nome = argumentos[i].slice(2);
    const valor = argumentos[i + 1] && !argumentos[i + 1].startsWith("--") ? argumentos[++i] : "sim";
    opcoes.set(nome, [...(opcoes.get(nome) ?? []), valor]);
  }
  return opcoes;
}
