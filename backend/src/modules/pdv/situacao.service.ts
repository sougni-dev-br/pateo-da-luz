// Situação da loja para a tela do aparelho (chips e aviso de "sem internet"). Só leitura: conta notas no banco e
// testa se há caminho até a SEFAZ. Não abre sessão fiscal, não usa certificado e não envia nada.
import net from "node:net";

import { prisma } from "../../config/database.js";
import { VERSAO_DO_PDV } from "./loja/versao.js";

/** Os mesmos servidores da emissão (fiscal/sefaz.ts): aqui só se abre e fecha a conexão. */
const SEFAZ = { PRODUCAO: "nfce.fazenda.sp.gov.br", HOMOLOGACAO: "homologacao.nfce.fazenda.sp.gov.br" } as const;
const ESPERA_DA_SONDA_MS = 2_000;
/** Todos os aparelhos perguntam a cada 30 s; a sonda é uma só nesse intervalo. */
const VALIDADE_DA_SONDA_MS = 30_000;

export type SituacaoDaLojaNoServidor = {
  restaurante: string | null;
  internet: boolean;
  emiteNota: boolean;
  /** Notas em contingência que o PDV ainda vai transmitir sozinho. */
  notasNaFila: number;
  /** Notas em contingência que a SEFAZ recusou: precisam de alguém. */
  notasRecusadas: number;
  versao: string;
};

type Dependencias = {
  emitente: () => Promise<{ nomeFantasia: string | null; razaoSocial: string; ambiente: keyof typeof SEFAZ } | null>;
  contarContingencias: () => Promise<{ naFila: number; recusadas: number }>;
  sondar: (host: string) => Promise<boolean>;
  agora: () => number;
};

export function criarSituacaoDaLoja({ emitente, contarContingencias, sondar, agora }: Dependencias) {
  let sonda: { host: string; em: number; resultado: Promise<boolean> } | null = null;
  const temInternet = (host: string) => {
    if (!sonda || sonda.host !== host || agora() - sonda.em >= VALIDADE_DA_SONDA_MS) {
      sonda = { host, em: agora(), resultado: sondar(host) };
    }
    return sonda.resultado;
  };

  return async (): Promise<SituacaoDaLojaNoServidor> => {
    const [dados, notas] = await Promise.all([emitente(), contarContingencias()]);
    return {
      restaurante: dados ? dados.nomeFantasia || dados.razaoSocial : null,
      internet: await temInternet(SEFAZ[dados?.ambiente ?? "PRODUCAO"]),
      emiteNota: Boolean(dados),
      notasNaFila: notas.naFila,
      notasRecusadas: notas.recusadas,
      versao: VERSAO_DO_PDV,
    };
  };
}

function sondarPorConexao(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const conexao = net.connect({ host, port: 443 });
    const terminar = (ok: boolean) => { conexao.destroy(); resolve(ok); };
    conexao.setTimeout(ESPERA_DA_SONDA_MS, () => terminar(false));
    conexao.once("connect", () => terminar(true));
    conexao.once("error", () => terminar(false));
  });
}

export const situacaoDaLoja = criarSituacaoDaLoja({
  emitente: () => prisma.fiscalEmitente.findUnique({ where: { id: "unico" }, select: { nomeFantasia: true, razaoSocial: true, ambiente: true } }),
  contarContingencias: async () => {
    const [naFila, recusadas] = await Promise.all([
      prisma.notaFiscal.count({ where: { estado: "CONTINGENCIA_PENDENTE", cStat: null } }),
      prisma.notaFiscal.count({ where: { estado: "CONTINGENCIA_PENDENTE", cStat: { not: null } } }),
    ]);
    return { naFila, recusadas };
  },
  sondar: sondarPorConexao,
  agora: Date.now,
});
