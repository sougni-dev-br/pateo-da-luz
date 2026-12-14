// Abre o pacote .tar.gz que veio da internet (plano §4.3). O arquivo já passou pela assinatura e pelo SHA-256, mas
// quem abre não confia no que há dentro: só entram arquivos e pastas comuns, com nome seguro, e nada sai da pasta de
// destino. Não usa o `tar` do computador: o comportamento dele com nome malicioso muda de versão para versão.
import { createReadStream } from "node:fs";
import { mkdir, open, readdir } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { createGunzip } from "node:zlib";

export class PacoteInvalido extends Error {}

export type LimitesDoPacote = { arquivos: number; bytes: number };
export const LIMITES_PADRAO: LimitesDoPacote = { arquivos: 200_000, bytes: 4 * 1024 ** 3 };

const BLOCO = 512;
// Nomes que o Windows trata como aparelho, em qualquer pasta e com qualquer extensão.
const RESERVADOS = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

/** Nome de dentro do pacote -> segmentos seguros, ou erro. */
export function segmentosSeguros(nome: string): string[] {
  const limpo = nome.replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  if (!limpo || limpo === ".") return [];
  if (/[\\:\x00-\x1f*?"<>|]/.test(limpo) || limpo.startsWith("/")) throw new PacoteInvalido(`Nome de arquivo inseguro no pacote: ${nome.slice(0, 80)}`);
  const segmentos = limpo.split("/");
  for (const s of segmentos) {
    if (!s || s === "." || s === ".." || /[. ]$/.test(s) || RESERVADOS.test(s) || /~\d/.test(s)) throw new PacoteInvalido(`Nome de arquivo inseguro no pacote: ${nome.slice(0, 80)}`);
  }
  return segmentos;
}

class Leitor {
  private fila: Buffer[] = [];
  private disponivel = 0;
  private readonly iterador: AsyncIterator<Buffer>;
  private fim = false;
  constructor(fluxo: AsyncIterable<Buffer>) {
    this.iterador = fluxo[Symbol.asyncIterator]();
  }
  private async encher(minimo: number) {
    while (this.disponivel < minimo && !this.fim) {
      const { value, done } = await this.iterador.next();
      if (done) this.fim = true;
      else { this.fila.push(value); this.disponivel += value.length; }
    }
  }
  /** Até `n` bytes (menos só no fim do arquivo). */
  async ate(n: number): Promise<Buffer> {
    await this.encher(Math.min(n, 1024 * 1024));
    const pedido = Math.min(n, this.disponivel);
    const saida = Buffer.concat(this.fila);
    this.fila = pedido < saida.length ? [saida.subarray(pedido)] : [];
    this.disponivel -= pedido;
    return saida.subarray(0, pedido);
  }
  async exato(n: number): Promise<Buffer> {
    const partes: Buffer[] = [];
    let falta = n;
    while (falta > 0) {
      const parte = await this.ate(falta);
      if (parte.length === 0) throw new PacoteInvalido("O pacote termina no meio de um arquivo.");
      partes.push(parte);
      falta -= parte.length;
    }
    return Buffer.concat(partes);
  }
}

const texto = (b: Buffer) => b.subarray(0, b.indexOf(0) === -1 ? b.length : b.indexOf(0)).toString("utf8");

function numero(campo: Buffer): number {
  // Base 256 (bit alto ligado) é o que o tar usa para arquivo maior que 8 GB: aqui nunca é legítimo.
  if (campo[0] & 0x80) throw new PacoteInvalido("Tamanho de arquivo fora do esperado no pacote.");
  const valor = texto(campo).trim();
  if (!/^[0-7]*$/.test(valor)) throw new PacoteInvalido("Cabeçalho do pacote ilegível.");
  return valor ? parseInt(valor, 8) : 0;
}

function registrosPax(dados: Buffer): Map<string, string> {
  const mapa = new Map<string, string>();
  let posicao = 0;
  while (posicao < dados.length) {
    const espaco = dados.indexOf(0x20, posicao);
    const tamanho = Number(dados.subarray(posicao, espaco).toString("ascii"));
    if (espaco < 0 || !Number.isInteger(tamanho) || tamanho <= 0 || posicao + tamanho > dados.length) throw new PacoteInvalido("Cabeçalho estendido do pacote ilegível.");
    const registro = dados.subarray(espaco + 1, posicao + tamanho - 1).toString("utf8");
    const igual = registro.indexOf("=");
    if (igual > 0) mapa.set(registro.slice(0, igual), registro.slice(igual + 1));
    posicao += tamanho;
  }
  return mapa;
}

/** Descompacta em `destino`, que precisa estar vazia ou não existir. Devolve quantos arquivos escreveu. */
export async function extrairPacote(pacote: string, destino: string, limites: LimitesDoPacote = LIMITES_PADRAO): Promise<number> {
  const raiz = resolve(destino);
  await mkdir(raiz, { recursive: true });
  if ((await readdir(raiz)).length > 0) throw new PacoteInvalido("A pasta de destino da versão não está vazia.");

  const leitor = new Leitor(createReadStream(pacote).pipe(createGunzip()) as unknown as AsyncIterable<Buffer>);
  let escritos = 0;
  let entradas = 0;
  let bytes = 0;
  let proximoNome: string | null = null;
  let proximoTamanho: number | null = null;
  let zeros = 0;

  try {
    for (;;) {
      const cabecalho = await leitor.ate(BLOCO).then(async (primeiro) => (primeiro.length === BLOCO ? primeiro : Buffer.concat([primeiro, await leitor.exato(BLOCO - primeiro.length).catch(() => { throw new PacoteInvalido("O pacote termina no meio de um cabeçalho."); })])));
      if (cabecalho.every((b) => b === 0)) {
        if (++zeros === 2) break;
        continue;
      }
      zeros = 0;
      const tipo = String.fromCharCode(cabecalho[156] || 0x30);
      let tamanho = numero(cabecalho.subarray(124, 136));
      let nome = texto(cabecalho.subarray(0, 100));
      if (texto(cabecalho.subarray(257, 262)) === "ustar") {
        const prefixo = texto(cabecalho.subarray(345, 500));
        if (prefixo) nome = `${prefixo}/${nome}`;
      }
      const preenchimento = (BLOCO - (tamanho % BLOCO)) % BLOCO;

      if (tipo === "x" || tipo === "g" || tipo === "L") {
        if (tamanho > 1024 * 1024) throw new PacoteInvalido("Cabeçalho estendido grande demais.");
        const dados = await leitor.exato(tamanho);
        await leitor.exato(preenchimento);
        if (tipo === "x") {
          const registros = registrosPax(dados);
          proximoNome = registros.get("path") ?? proximoNome;
          const tamanhoPax = registros.get("size");
          if (tamanhoPax !== undefined) {
            if (!/^\d+$/.test(tamanhoPax)) throw new PacoteInvalido("Cabeçalho estendido ilegível.");
            proximoTamanho = Number(tamanhoPax);
          }
        } else if (tipo === "L") proximoNome = texto(dados);
        continue;
      }
      if (proximoNome !== null) nome = proximoNome;
      if (proximoTamanho !== null) tamanho = proximoTamanho;
      proximoNome = null;
      proximoTamanho = null;

      if (tipo !== "0" && tipo !== "5") throw new PacoteInvalido("O pacote tem um item que não é arquivo nem pasta (atalho ou dispositivo).");
      const segmentos = segmentosSeguros(nome);
      const alvo = join(raiz, ...segmentos);
      if (alvo !== raiz && !alvo.startsWith(raiz + sep)) throw new PacoteInvalido("Um arquivo do pacote sairia da pasta da versão.");

      if (tipo === "5") {
        if (++entradas > limites.arquivos) throw new PacoteInvalido("O pacote tem arquivos demais.");
        if (segmentos.length > 0) await mkdir(alvo, { recursive: true });
        if (tamanho > 0) throw new PacoteInvalido("Pasta com conteúdo no pacote.");
        continue;
      }
      if (segmentos.length === 0) throw new PacoteInvalido("Arquivo sem nome no pacote.");
      entradas += 1;
      if (++escritos > limites.arquivos || entradas > limites.arquivos) throw new PacoteInvalido("O pacote tem arquivos demais.");
      bytes += tamanho;
      if (bytes > limites.bytes) throw new PacoteInvalido("O pacote, aberto, ocuparia espaço demais.");
      await mkdir(dirname(alvo), { recursive: true });
      // "wx": nunca escreve por cima do que já existe (nem de um nome repetido dentro do próprio pacote).
      const arquivo = await open(alvo, "wx");
      try {
        let falta = tamanho;
        while (falta > 0) {
          const parte = await leitor.ate(falta);
          if (parte.length === 0) throw new PacoteInvalido("O pacote termina no meio de um arquivo.");
          await arquivo.write(parte);
          falta -= parte.length;
        }
      } finally {
        await arquivo.close();
      }
      await leitor.exato((BLOCO - (tamanho % BLOCO)) % BLOCO);
    }
  } catch (erro) {
    if (erro instanceof PacoteInvalido) throw erro;
    // gzip quebrado, disco cheio etc.: quem chama distingue pelo código.
    if ((erro as NodeJS.ErrnoException).code?.startsWith("Z_")) throw new PacoteInvalido("O pacote está corrompido.");
    throw erro;
  }
  return escritos;
}
