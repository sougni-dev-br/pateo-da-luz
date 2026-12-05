// Conflitos e alertas, calculados sobre os itens já normalizados. Sem banco. O Calendário só
// sinaliza: nada é bloqueado nem alterado.
import type { Item, Periodo, Turno } from "./adapters/tipos.js";
import { diasEntre, somarDias } from "./calendario.datas.js";

export type Gravidade = "conflito" | "atencao" | "info";

export type Alerta = {
  data: string; turno?: Turno;
  tipo: "evento_x_reserva" | "eventos_mesmo_ambiente" | "evento_sem_ambiente" | "dia_fechado" | "ambiente_bloqueado" | "bloqueio_sem_ambiente" | "pre_reserva_proxima" | "dia_fechado_com_evento" | "prazo_proximo" | "prazo_vencido";
  gravidade: Gravidade; mensagem: string; itens: string[];
};

const RESERVA_ATIVA = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA"];
const EVENTO_FECHADO_ATIVO = ["APROVADO", "CONTRATO_ASSINADO", "REALIZADO"];
const DIAS_PARA_CONFIRMAR = 2;
const ORDEM: Record<Gravidade, number> = { conflito: 0, atencao: 1, info: 2 };

const cruzaTurno = (a: Item, b: Item) => a.turno === "DIA_TODO" || b.turno === "DIA_TODO" || a.turno === b.turno;
const mesmoAmbiente = (a: Item, b: Item) => a.ambiente !== null && a.ambiente === b.ambiente;
/** Um evento ainda não aprovado continua valendo como a reserva que é. */
const ocupa = (i: Item) => {
  if (i.origem !== "reservas") return false;
  if (i.situacaoDaReserva) return RESERVA_ATIVA.includes(i.situacaoDaReserva);
  return (i.tipo === "evento_fechado" ? EVENTO_FECHADO_ATIVO : RESERVA_ATIVA).includes(i.status ?? "");
};
const ids = (principal: Item, outros: Item[]) => [principal.id, ...outros.map((o) => o.id)];
const quantos = (n: number) => (n === 1 ? "1 reserva" : `${n} reservas`);

type Dia = { itens: Item[]; ocupantes: Item[]; externos: Item[] };

function doEventoQueBloqueia(evento: Item, { itens: doDia, ocupantes }: Dia, data: string): Alerta[] {
  if (!evento.ambiente) {
    return [{ data, turno: evento.turno, tipo: "evento_sem_ambiente", gravidade: "info", mensagem: `${evento.titulo}: evento fechado sem ambiente informado.`, itens: [evento.id] }];
  }
  const reservas = ocupantes.filter((r) => r !== evento && !r.bloqueiaAmbiente && mesmoAmbiente(evento, r) && cruzaTurno(evento, r));
  // Cada par de eventos é visto uma vez só.
  const outros = doDia.slice(doDia.indexOf(evento) + 1).filter((o) => o.bloqueiaAmbiente && mesmoAmbiente(evento, o) && cruzaTurno(evento, o));
  const alertas: Alerta[] = [];
  if (reservas.length) {
    alertas.push({ data, turno: evento.turno, tipo: "evento_x_reserva", gravidade: "conflito", mensagem: `${evento.titulo} fecha o ambiente, que tem ${quantos(reservas.length)}.`, itens: ids(evento, reservas) });
  }
  for (const outro of outros) {
    alertas.push({ data, turno: evento.turno, tipo: "eventos_mesmo_ambiente", gravidade: "conflito", mensagem: `${evento.titulo} e ${outro.titulo} ocupam o mesmo ambiente.`, itens: [evento.id, outro.id] });
  }
  return alertas;
}

function daAnotacao(nota: Item, { ocupantes, externos }: Dia, data: string): Alerta[] {
  if (nota.efeito !== "DIA_FECHADO" && nota.efeito !== "BLOQUEIO_AMBIENTE") return [];
  const fechaTudo = nota.efeito === "DIA_FECHADO";
  if (!fechaTudo && !nota.ambiente) {
    return [{ data, turno: nota.turno, tipo: "bloqueio_sem_ambiente", gravidade: "info", mensagem: `${nota.titulo}: bloqueio sem ambiente informado.`, itens: [nota.id] }];
  }
  const atingidas = ocupantes.filter((r) => cruzaTurno(nota, r) && (fechaTudo || mesmoAmbiente(nota, r)));
  const alertas: Alerta[] = [];
  if (atingidas.length) {
    alertas.push({
      data, turno: nota.turno, tipo: fechaTudo ? "dia_fechado" : "ambiente_bloqueado", gravidade: "conflito",
      mensagem: `${nota.titulo}: ${quantos(atingidas.length)} ${fechaTudo ? "num dia fechado" : "no ambiente bloqueado"}.`, itens: ids(nota, atingidas),
    });
  }
  const eventos = fechaTudo ? externos : [];
  if (eventos.length) {
    alertas.push({ data, turno: nota.turno, tipo: "dia_fechado_com_evento", gravidade: "info", mensagem: `${nota.titulo}: há evento no Painel neste dia (${eventos.map((e) => e.titulo).join(", ")}).`, itens: ids(nota, eventos) });
  }
  return alertas;
}

function dePreReserva(item: Item, data: string, hoje: string): Alerta[] {
  const faltam = diasEntre(hoje, data);
  if ((item.situacaoDaReserva ?? item.status) !== "PRE_RESERVA" || faltam < 0 || faltam > DIAS_PARA_CONFIRMAR) return [];
  return [{ data, turno: item.turno, tipo: "pre_reserva_proxima", gravidade: "atencao", mensagem: `${item.titulo}: pré-reserva ainda não confirmada.`, itens: [item.id] }];
}

const quandoVence = (faltam: number) => {
  if (faltam === 0) return "vence hoje";
  if (faltam === 1) return "vence amanhã";
  if (faltam > 1) return `vence em ${faltam} dias`;
  return faltam === -1 ? "venceu ontem" : `venceu há ${-faltam} dias`;
};

function dePrazo(item: Item, data: string, hoje: string): Alerta[] {
  const faltam = diasEntre(hoje, data);
  if (item.avisoDias === undefined || faltam > item.avisoDias) return [];
  return [{ data, tipo: faltam < 0 ? "prazo_vencido" : "prazo_proximo", gravidade: "atencao", mensagem: `${item.titulo}: ${quandoVence(faltam)}.`, itens: [item.id] }];
}

function itensPorDia(itens: Item[], { inicio, fim }: Periodo) {
  const dias = new Map<string, Item[]>();
  for (const item of itens) {
    const de = item.inicio.slice(0, 10) > inicio ? item.inicio.slice(0, 10) : inicio;
    const ate = item.fim.slice(0, 10) < fim ? item.fim.slice(0, 10) : fim;
    for (let data = de; data <= ate; data = somarDias(data, 1)) {
      const doDia = dias.get(data);
      if (doDia) doDia.push(item);
      else dias.set(data, [item]);
    }
  }
  return dias;
}

export function cruzar(itens: Item[], { inicio, fim, hoje }: Periodo & { hoje: string }): Alerta[] {
  const alertas = [...itensPorDia(itens, { inicio, fim })].flatMap(([data, doDia]) => {
    const dia: Dia = { itens: doDia, ocupantes: doDia.filter(ocupa), externos: doDia.filter((i) => i.tipo === "evento_externo") };
    return doDia.flatMap((item) => [
      ...(item.bloqueiaAmbiente ? doEventoQueBloqueia(item, dia, data) : []),
      ...daAnotacao(item, dia, data),
      ...dePreReserva(item, data, hoje),
      ...dePrazo(item, data, hoje),
    ]);
  });
  return alertas.sort((a, b) => a.data.localeCompare(b.data) || ORDEM[a.gravidade] - ORDEM[b.gravidade]);
}
