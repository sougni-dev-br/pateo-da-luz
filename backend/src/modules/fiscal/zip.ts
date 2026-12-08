// Zip mínimo (deflate, sem zip64) para a exportação do contador: só o zlib do Node, sem pacote novo.
// Formato: PKWARE APPNOTE 6.3 (cabeçalho local, dados, diretório central, fim do diretório central).
import { deflateRawSync } from "node:zlib";

/** Já comprimido em deflate puro, com o CRC e o tamanho original: entra no zip sem descomprimir. */
export type Comprimido = { deflate: Buffer; crc: number; tamanho: number };
export type ArquivoDoZip = { nome: string; data: Date } & ({ dados: Buffer } | { comprimido: Comprimido });

/** Teto do formato sem zip64. Um mês do salão fica muito abaixo. */
export const LIMITE_DE_ARQUIVOS = 65_535;
const LIMITE_DE_BYTES = 0xffff_ffff;

const TABELA_CRC = (() => {
  const tabela = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb8_8320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c >>> 0;
  }
  return tabela;
})();

export function crc32(dados: Buffer): number {
  let c = 0xffff_ffff;
  for (const byte of dados) c = TABELA_CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffff_ffff) >>> 0;
}

/**
 * O gzip de um membro só, sem nome nem campos opcionais (o que o gzipSync grava), já é deflate puro com o CRC-32 e o
 * tamanho no rodapé (RFC 1952): o zip reaproveita sem descomprimir e comprimir de novo. Fora desse formato: null.
 */
export function deflateDoGzip(gz: Buffer): Comprimido | null {
  if (gz.length < 18 || gz[0] !== 0x1f || gz[1] !== 0x8b || gz[2] !== 8 || gz[3] !== 0) return null;
  return { deflate: gz.subarray(10, gz.length - 8), crc: gz.readUInt32LE(gz.length - 8), tamanho: gz.readUInt32LE(gz.length - 4) };
}

/** Data e hora no formato do MS-DOS, no horário de Brasília (o que o contador vê ao abrir o zip). */
function dataDoDos(data: Date): { hora: number; dia: number } {
  const local = new Date(data.getTime() - 3 * 3_600_000);
  const ano = Math.max(local.getUTCFullYear(), 1980);
  return {
    hora: (local.getUTCHours() << 11) | (local.getUTCMinutes() << 5) | Math.floor(local.getUTCSeconds() / 2),
    dia: ((ano - 1980) << 9) | ((local.getUTCMonth() + 1) << 5) | local.getUTCDate(),
  };
}

/** Monta o zip inteiro em memória. Nome em UTF-8 (bit 11), sem pastas vazias nem caminho absoluto. */
export function montarZip(arquivos: ArquivoDoZip[]): Buffer {
  if (arquivos.length > LIMITE_DE_ARQUIVOS) throw new Error(`O zip aceita até ${LIMITE_DE_ARQUIVOS} arquivos.`);
  const partes: Buffer[] = [];
  const central: Buffer[] = [];
  let posicao = 0;
  for (const arquivo of arquivos) {
    if (!arquivo.nome || arquivo.nome.startsWith("/") || arquivo.nome.split("/").includes("..")) throw new Error(`Nome inválido no zip: ${arquivo.nome}`);
    const nome = Buffer.from(arquivo.nome, "utf8");
    const { deflate: comprimido, crc, tamanho } = "comprimido" in arquivo
      ? arquivo.comprimido
      : { deflate: deflateRawSync(arquivo.dados), crc: crc32(arquivo.dados), tamanho: arquivo.dados.length };
    const { hora, dia } = dataDoDos(arquivo.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x0403_4b50, 0);
    local.writeUInt16LE(20, 4); // versão para extrair: 2.0 (deflate)
    local.writeUInt16LE(0x0800, 6); // nome em UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(hora, 10);
    local.writeUInt16LE(dia, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(tamanho, 22);
    local.writeUInt16LE(nome.length, 26);
    local.writeUInt16LE(0, 28);

    const entrada = Buffer.alloc(46);
    entrada.writeUInt32LE(0x0201_4b50, 0);
    entrada.writeUInt16LE(20, 4); // feito por: 2.0
    entrada.writeUInt16LE(20, 6);
    entrada.writeUInt16LE(0x0800, 8);
    entrada.writeUInt16LE(8, 10);
    entrada.writeUInt16LE(hora, 12);
    entrada.writeUInt16LE(dia, 14);
    entrada.writeUInt32LE(crc, 16);
    entrada.writeUInt32LE(comprimido.length, 20);
    entrada.writeUInt32LE(tamanho, 24);
    entrada.writeUInt16LE(nome.length, 28);
    // extra, comentário, disco, atributos internos e externos: zero
    entrada.writeUInt32LE(posicao, 42);

    partes.push(local, nome, comprimido);
    central.push(entrada, nome);
    posicao += local.length + nome.length + comprimido.length;
    if (posicao > LIMITE_DE_BYTES) throw new Error("O zip passou de 4 GB.");
  }
  const diretorio = Buffer.concat(central);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x0605_4b50, 0);
  fim.writeUInt16LE(arquivos.length, 8);
  fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(posicao, 16);
  return Buffer.concat([...partes, diretorio, fim]);
}
