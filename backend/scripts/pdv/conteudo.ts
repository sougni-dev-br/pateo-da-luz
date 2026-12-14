// O que entra no pacote da loja: o código compilado que as entradas alcançam e as dependências deles, copiadas
// como estão instaladas (as mesmas que passaram nos testes).
import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const IMPORTS = /(?:^\s*(?:import|export)\b[^;"']*?\bfrom\s*|^\s*import\s*|\bimport\s*\(\s*)["']([^"']+)["']/gm;

const nomeDoPacoteImportado = (alvo: string) => alvo.split("/").slice(0, alvo.startsWith("@") ? 2 : 1).join("/");

export function alcancados(pasta: string, entradas: string[]): { arquivos: string[]; pacotes: string[] } {
  const arquivos = new Set<string>();
  const pacotes = new Set<string>();
  const fila = entradas.map((entrada) => resolve(pasta, entrada));
  while (fila.length > 0) {
    const arquivo = fila.pop()!;
    const nome = relative(pasta, arquivo).split(sep).join("/");
    if (arquivos.has(nome)) continue;
    arquivos.add(nome);
    for (const [, alvo] of readFileSync(arquivo, "utf8").matchAll(IMPORTS)) {
      if (alvo.startsWith("node:")) continue;
      if (!alvo.startsWith(".")) { pacotes.add(nomeDoPacoteImportado(alvo)); continue; }
      const caminho = resolve(dirname(arquivo), alvo);
      if (!existsSync(caminho)) throw new Error(`${nome} importa ${alvo}, que não existe`);
      fila.push(caminho);
    }
  }
  return { arquivos: [...arquivos], pacotes: [...pacotes] };
}

export type EntradaDoLock = {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

/** Caminhos de `node_modules` (como no package-lock) das dependências diretas e de tudo o que elas pedem. */
export function dependenciasDoPacote(lock: Record<string, EntradaDoLock>, diretas: string[]): string[] {
  // Como o Node resolve: o node_modules do próprio pacote e depois os de cima.
  const achar = (nome: string, de: string): string | undefined => {
    for (let base = de; ; base = base.slice(0, Math.max(base.lastIndexOf("/node_modules/"), 0))) {
      const chave = base ? `${base}/node_modules/${nome}` : `node_modules/${nome}`;
      if (chave in lock) return chave;
      if (!base) return undefined;
    }
  };
  const vistos = new Set<string>();
  const pedir = (nome: string, de: string, obrigatoria: boolean) => {
    const chave = achar(nome, de);
    if (!chave) {
      if (obrigatoria) throw new Error(`Dependência ${nome} não está instalada.`);
      return;
    }
    if (vistos.has(chave)) return;
    vistos.add(chave);
    const entrada = lock[chave];
    for (const dep of Object.keys(entrada.dependencies ?? {})) pedir(dep, chave, true);
    for (const dep of Object.keys(entrada.optionalDependencies ?? {})) pedir(dep, chave, false);
    // Dependência de par opcional só vai se alguém a pedir de verdade.
    for (const dep of Object.keys(entrada.peerDependencies ?? {})) {
      if (!entrada.peerDependenciesMeta?.[dep]?.optional) pedir(dep, chave, true);
    }
  };
  for (const nome of diretas) pedir(nome, "", true);
  return [...vistos];
}

export function estaDentroDeRepositorio(caminho: string): boolean {
  for (let pasta = dirname(resolve(caminho)); ; pasta = dirname(pasta)) {
    if (existsSync(join(pasta, ".git"))) return true;
    if (dirname(pasta) === pasta) return false;
  }
}

/** Só os blocos de certificado do arquivo: chave privada passada por engano não pode ir para o pacote público. */
export function certificadosDe(texto: string): string {
  if (/PRIVATE KEY/.test(texto)) throw new Error("O arquivo de raízes tem chave privada: passe só os certificados.");
  const blocos = texto.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  if (!blocos) throw new Error("O arquivo de raízes não tem nenhum certificado.");
  for (const bloco of blocos) new X509Certificate(bloco);
  return `${blocos.join("\n")}\n`;
}
