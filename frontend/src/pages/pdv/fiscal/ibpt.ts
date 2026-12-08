// Leitura do arquivo do IBPT (tabela de tributos aproximados, Lei 12.741/2012), feita na tela para não passar o
// arquivo inteiro pelo servidor: o CSV vira linhas de NCM e sobe em pedaços.
import type { PedacoDeTributos } from "../../../api/pdvFiscal";

/** O /pdv aceita corpo de até 64 kB: 300 linhas dão ~36 kB (o servidor aceita até 400). */
export const TAMANHO_DO_PEDACO = 300;

export type TabelaIbpt = Omit<PedacoDeTributos, "linhas"> & { linhas: PedacoDeTributos["linhas"] };

/** "31/01/2027" → "2027-01-31"; já em ISO passa direto. */
function dataIso(texto: string): string {
  const t = texto.trim();
  const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  throw new Error(`Data inválida no arquivo: "${t}".`);
}

/** Separa por ";" respeitando aspas (a descrição do IBPT pode trazer ";" dentro de aspas). */
export function separar(linha: string): string[] {
  const campos: string[] = [];
  let atual = "";
  let entreAspas = false;
  for (let i = 0; i < linha.length; i += 1) {
    const ch = linha[i];
    if (ch === '"') {
      if (entreAspas && linha[i + 1] === '"') { atual += '"'; i += 1; } else entreAspas = !entreAspas;
    } else if (ch === ";" && !entreAspas) {
      campos.push(atual);
      atual = "";
    } else atual += ch;
  }
  campos.push(atual);
  return campos;
}

const aliquota = (texto: string) => {
  const t = (texto ?? "").trim().replace(",", ".");
  return t === "" ? "0" : t;
};

/** Cabeçalho do IBPT: codigo;ex;tipo;descricao;nacionalfederal;importadosfederal;estadual;municipal;vigenciainicio;vigenciafim;chave;versao;fonte */
export function lerTabelaIbpt(texto: string): TabelaIbpt {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (linhas.length < 2) throw new Error("O arquivo está vazio.");
  const cabecalho = separar(linhas[0]).map((c) => c.trim().toLowerCase());
  const col = (nome: string) => {
    const i = cabecalho.indexOf(nome);
    if (i < 0) throw new Error(`Este não parece o arquivo do IBPT: falta a coluna "${nome}".`);
    return i;
  };
  const c = {
    codigo: col("codigo"), ex: col("ex"), tipo: col("tipo"), fn: col("nacionalfederal"), fi: col("importadosfederal"),
    est: col("estadual"), mun: col("municipal"), ini: col("vigenciainicio"), fim: col("vigenciafim"), versao: col("versao"), fonte: col("fonte"),
  };
  const ncm: PedacoDeTributos["linhas"] = [];
  let primeira: string[] | null = null;
  for (const linha of linhas.slice(1)) {
    const v = separar(linha);
    // Tipo 0 é NCM (mercadoria); 1 e 2 são serviços, que a NFC-e do salão não usa.
    if (v[c.tipo]?.trim() !== "0") continue;
    const codigo = v[c.codigo].trim();
    if (!/^\d{8}$/.test(codigo)) continue;
    primeira ??= v;
    ncm.push({
      ncm: codigo, ex: (v[c.ex] ?? "").trim(), federalNacional: aliquota(v[c.fn]), federalImportado: aliquota(v[c.fi]),
      estadual: aliquota(v[c.est]), municipal: aliquota(v[c.mun]),
    });
  }
  if (!primeira) throw new Error("O arquivo não tem nenhuma linha de NCM.");
  return {
    versao: primeira[c.versao].trim(), fonte: primeira[c.fonte].trim() || "IBPT",
    vigenciaInicio: dataIso(primeira[c.ini]), vigenciaFim: dataIso(primeira[c.fim]), linhas: ncm,
  };
}

export function emPedacos(tabela: TabelaIbpt, tamanho = TAMANHO_DO_PEDACO): PedacoDeTributos[] {
  const pedacos: PedacoDeTributos[] = [];
  for (let i = 0; i < tabela.linhas.length; i += tamanho) pedacos.push({ ...tabela, linhas: tabela.linhas.slice(i, i + tamanho) });
  return pedacos;
}
