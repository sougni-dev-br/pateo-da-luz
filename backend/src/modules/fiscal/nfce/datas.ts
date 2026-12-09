// Datas da nota no fuso de São Paulo, no formato do leiaute (AAAA-MM-DDThh:mm:ssTZD).
const FUSO = "America/Sao_Paulo";

const formatador = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function partes(data: Date) {
  const p = Object.fromEntries(formatador.formatToParts(data).map((x) => [x.type, x.value]));
  return { ano: p.year, mes: p.month, dia: p.day, hora: p.hour, minuto: p.minute, segundo: p.second };
}

/** Diferença do fuso em minutos naquele instante (−180 em São Paulo hoje). */
export function deslocamentoEmMinutos(data: Date): number {
  const p = partes(data);
  const comoUtc = Date.UTC(Number(p.ano), Number(p.mes) - 1, Number(p.dia), Number(p.hora), Number(p.minuto), Number(p.segundo));
  return Math.round((comoUtc - Math.floor(data.getTime() / 1000) * 1000) / 60_000);
}

export function dataHoraFiscal(data: Date): string {
  if (Number.isNaN(data.getTime())) throw new RangeError("Data inválida.");
  const p = partes(data);
  const minutos = deslocamentoEmMinutos(data);
  const sinal = minutos < 0 ? "-" : "+";
  const abs = Math.abs(minutos);
  const tz = `${sinal}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${p.ano}-${p.mes}-${p.dia}T${p.hora}:${p.minuto}:${p.segundo}${tz}`;
}

/** AAMM da emissão, como entra na chave. */
export function anoMesDeSaoPaulo(data: Date): string {
  const p = partes(data);
  return p.ano.slice(2) + p.mes;
}

/** Dia do mês (DD) da emissão, como entra no QR Code offline. */
export function diaDeSaoPaulo(data: Date): string {
  return partes(data).dia;
}
