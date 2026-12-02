// O que muda de texto entre o salão e o delivery na aba Vilões.
import type { CanalDosViloes, DadosDosViloes } from "../../../api/client";

export const CANAIS_DOS_VILOES: Array<{ value: CanalDosViloes; label: string }> = [
  { value: "salao", label: "Salão" },
  { value: "delivery", label: "Delivery (99)" },
];

export const ehCanal = (v: string | null): v is CanalDosViloes => v === "salao" || v === "delivery";

export type TextosDoCanal = {
  /** "salão" / "delivery": completa "pratos do …" e "CMV médio do …". */
  nome: string;
  semVenda: string;
  semPreco: string;
  rotuloDoPreco: string;
  semPratos: string;
};

export const TEXTOS_DO_CANAL: Record<CanalDosViloes, TextosDoCanal> = {
  salao: {
    nome: "salão",
    semVenda: "sem venda ligada ao PDV",
    semPreco: "sem preço de venda",
    rotuloDoPreco: "Venda",
    semPratos: "Entram os pratos do salão com ficha técnica completa, preço de venda e produto do PDV ligado, com vendas nos últimos 30 dias.",
  },
  delivery: {
    nome: "delivery",
    semVenda: "sem venda na 99",
    semPreco: "sem o valor que entra por venda",
    rotuloDoPreco: "Recebe",
    semPratos: "Entram os pratos do delivery com ficha técnica completa e vendidos na 99 nos últimos 30 dias.",
  },
};

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Texto de cobertura: quantas fichas entraram e por que as outras ficaram de fora. */
export function textoDaCobertura(dados: DadosDosViloes, canal: CanalDosViloes): string {
  const c = dados.cobertura;
  const textos = TEXTOS_DO_CANAL[canal];
  const fora = [
    c.semVenda > 0 && `${c.semVenda} ${textos.semVenda}`,
    c.custoIncompleto > 0 && `${c.custoIncompleto} com custo incompleto`,
    c.semPreco > 0 && `${c.semPreco} ${textos.semPreco}`,
  ].filter(Boolean);
  const base = `Analisadas ${c.analisadas} de ${plural(c.fichasDoSalao, `ficha do ${textos.nome}`, `fichas do ${textos.nome}`)}`;
  return fora.length ? `${base}. Ficaram de fora: ${fora.join("; ")}.` : `${base}.`;
}
