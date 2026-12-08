// Leitor de zip só para os testes: confere o que o montarZip gravou (fim do diretório, diretório central, cabeçalho
// local igual ao central, CRC e conteúdo). Leitores sequenciais usam só o cabeçalho local: ele tem de bater.
import { inflateRawSync } from "node:zlib";

import { crc32 } from "../zip.js";

export type EntradaLida = { nome: string; dados: Buffer; utf8: boolean; hora: number; dia: number };

export function lerZip(zip: Buffer): EntradaLida[] {
  const fim = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (fim < 0) throw new Error("zip sem o fim do diretório central");
  const total = zip.readUInt16LE(fim + 10);
  if (zip.readUInt16LE(fim + 8) !== total) throw new Error("contagens do fim do diretório divergem");
  const inicioDoDiretorio = zip.readUInt32LE(fim + 16);
  if (inicioDoDiretorio + zip.readUInt32LE(fim + 12) !== fim) throw new Error("tamanho do diretório central errado");
  let p = inicioDoDiretorio;
  const entradas: EntradaLida[] = [];
  for (let i = 0; i < total; i += 1) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error("entrada do diretório central inválida");
    const flags = zip.readUInt16LE(p + 8);
    const crc = zip.readUInt32LE(p + 16);
    const tamanho = zip.readUInt32LE(p + 20);
    const original = zip.readUInt32LE(p + 24);
    const tamNome = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const nome = zip.subarray(p + 46, p + 46 + tamNome).toString("utf8");
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error("cabeçalho local inválido");
    // flags, método, hora, data, CRC, tamanhos (local 6..26) = central 8..28; e o mesmo nome.
    if (!zip.subarray(local + 6, local + 26).equals(zip.subarray(p + 8, p + 28))) throw new Error(`cabeçalho local diverge do central em ${nome}`);
    if (zip.subarray(local + 30, local + 30 + zip.readUInt16LE(local + 26)).toString("utf8") !== nome) throw new Error(`nome local diverge em ${nome}`);
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const dados = inflateRawSync(zip.subarray(inicio, inicio + tamanho));
    if (dados.length !== original || crc32(dados) !== crc) throw new Error(`CRC ou tamanho errado em ${nome}`);
    entradas.push({ nome, dados, utf8: (flags & 0x0800) !== 0, hora: zip.readUInt16LE(p + 12), dia: zip.readUInt16LE(p + 14) });
    p += 46 + tamNome + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  if (p !== fim) throw new Error("sobra entre o diretório central e o fim");
  return entradas;
}
