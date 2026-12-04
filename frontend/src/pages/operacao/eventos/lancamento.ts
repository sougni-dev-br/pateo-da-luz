import type { EventLaunchInput, EventOnPeriod, EventOrigin, EventSeriesMatch } from "../../../api/client";
import { diaMes } from "./formato";

/** Um evento que está sendo digitado no lançamento. */
export type Rascunho = {
  chave: number;
  titulo: string;
  mesmasDatas: boolean;
  inicio: string;
  fim: string;
  publico: string;
  andar: string;
  contato: string;
  notas: string;
  origem: EventOrigin;
  sugestoes: EventSeriesMatch[];
  /** undefined = ainda não escolheu; null = evento novo; string = série existente. */
  serie: string | null | undefined;
  junto: boolean;
};

export const MAXIMO_POR_LANCAMENTO = 5;

export function novoRascunho(chave: number, data: string): Rascunho {
  return { chave, titulo: "", mesmasDatas: chave > 0, inicio: data, fim: data, publico: "", andar: "", contato: "", notas: "", origem: "CENTRO_CONVENCOES", sugestoes: [], serie: undefined, junto: false };
}

/** Quem marcou "mesmas datas" acompanha o primeiro evento. */
export function datasDe(r: Rascunho, primeiro: Rascunho): { inicio: string; fim: string } {
  const dono = r.mesmasDatas ? primeiro : r;
  return { inicio: dono.inicio, fim: dono.fim };
}

/** Tira um evento sem mudar as datas que os outros estavam mostrando. */
export function semOEvento(lista: Rascunho[], chave: number): Rascunho[] {
  const restantes = lista.filter((r) => r.chave !== chave).map((r) => ({ r, d: datasDe(r, lista[0]) }));
  return restantes.map(({ r, d }, n) => {
    const continuaIgual = n > 0 && d.inicio === restantes[0].d.inicio && d.fim === restantes[0].d.fim;
    return !r.mesmasDatas || continuaIgual ? r : { ...r, ...d, mesmasDatas: false };
  });
}

/** Os períodos digitados, sem repetição, como "início|fim". Período incompleto fica de fora. */
export function periodosDe(rascunhos: Rascunho[]): string[] {
  const validos = rascunhos.map((r) => datasDe(r, rascunhos[0])).filter((d) => d.inicio && d.fim && d.fim >= d.inicio);
  return [...new Set(validos.map((d) => `${d.inicio}|${d.fim}`))].sort();
}

/** Os já lançados que dividem ao menos um dia com algum dos que estão sendo digitados, com o grupo de cada um. */
export function nosMesmosDias(existentes: EventOnPeriod[], rascunhos: Rascunho[]): EventOnPeriod[][] {
  const cruza = (e: EventOnPeriod) => rascunhos.some((r) => {
    const { inicio, fim } = datasDe(r, rascunhos[0]);
    return e.dates.some((d) => d >= inicio && d <= fim);
  });
  const grupos = new Map<string, EventOnPeriod[]>();
  for (const e of existentes) {
    const chave = e.coalitionId ?? e.editionId;
    grupos.set(chave, [...(grupos.get(chave) ?? []), e]);
  }
  return [...grupos.values()].filter((g) => g.some(cruza));
}

export function intervalo(datas: string[]): string {
  const primeira = datas[0];
  const ultima = datas[datas.length - 1];
  return primeira === ultima ? diaMes(primeira) : `${diaMes(primeira)} a ${diaMes(ultima)}`;
}

/** "21ª Feira de Exemplo 2025" vira "22ª Feira de Exemplo 2026". */
export function proximoTitulo(anterior: string, inicioAnterior: string, inicio: string): string {
  const comNumero = anterior.replace(/(?<!\d)(\d{1,3})(\s*[ºª°])/, (_, n: string, s: string) => `${Number(n) + 1}${s}`);
  return comNumero.replace(new RegExp(`(?<!\\d)${inicioAnterior.slice(0, 4)}(?!\\d)`), inicio.slice(0, 4));
}

const nomeDe = (r: Rascunho, i: number) => r.titulo.trim() || `Evento ${i + 1}`;

/** O que falta para lançar, em uma frase; null quando está tudo certo. */
export function pendencia(rascunhos: Rascunho[], juntarCom: string[]): string | null {
  for (const [i, r] of rascunhos.entries()) {
    const qual = rascunhos.length > 1 ? ` (${nomeDe(r, i)})` : "";
    if (r.titulo.trim().length < 2) return `Escreva o nome do evento como está na circular${qual}.`;
    const { inicio, fim } = datasDe(r, rascunhos[0]);
    if (!inicio || !fim || fim < inicio) return `Confira as datas${qual}: o fim não pode ser antes do início.`;
    if (r.sugestoes.length > 0 && r.serie === undefined) return `Diga se é uma edição de um evento que já conhecemos ou um evento novo${qual}.`;
  }
  if (rascunhos.length === 1) return null;
  const marcados = rascunhos.filter((r) => r.junto).length;
  if (juntarCom.length && !marcados) return "Marque qual dos eventos novos é feito junto com os já lançados.";
  if (marcados === 1 && !juntarCom.length) return "Para ser coligação, marque pelo menos dois eventos.";
  return null;
}

export function montarLancamento(rascunhos: Rascunho[], juntarCom: string[]): EventLaunchInput {
  // Com um evento só, marcar um já lançado já diz que os dois são feitos juntos.
  const sozinho = rascunhos.length === 1;
  return {
    joinWith: juntarCom,
    events: rascunhos.map((r) => {
      const { inicio, fim } = datasDe(r, rascunhos[0]);
      return {
        seriesId: r.serie ?? null,
        newSeriesName: r.serie ? null : r.titulo.trim(),
        newSeriesOrigin: r.origem,
        title: r.titulo.trim(),
        startDate: inicio,
        endDate: fim,
        announcedAudience: r.publico.replace(/\D/g, "") ? Number(r.publico.replace(/\D/g, "")) : null,
        floor: r.andar.trim() || null,
        contact: r.contato.trim() || null,
        notes: r.notas.trim() || null,
        junto: sozinho ? juntarCom.length > 0 : r.junto,
      };
    }),
  };
}
