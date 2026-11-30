// Faixa das semanas sobre os dias da Escala (só na tela, não sai na impressão): ajuda a contar as 2 folgas de
// cada semana. A semana começa no domingo, como a conta das folgas previstas; os dias antes do 1º domingo são
// o fim da semana que começou no mês anterior.

export type SemanaDaGrade = { rotulo: string; titulo: string; primeiroDia: number; dias: number };

const ddmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function semanasDaGrade(ano: number, mes: number, dias: Array<{ day: number; dow: number }>): SemanaDaGrade[] {
  const semanas: SemanaDaGrade[] = [];
  let numero = 0;
  for (const d of dias) {
    const abre = d.dow === 0 || semanas.length === 0;
    if (!abre) {
      semanas[semanas.length - 1].dias += 1;
      continue;
    }
    // A semana vai do domingo ao sábado, mesmo que comece ou termine fora do mês.
    const domingo = new Date(Date.UTC(ano, mes - 1, d.day - d.dow));
    const sabado = new Date(Date.UTC(ano, mes - 1, d.day - d.dow + 6));
    const veioDoMesAnterior = d.dow !== 0;
    if (veioDoMesAnterior) {
      semanas.push({
        rotulo: `sem. de ${ddmm(domingo)}`,
        titulo: `Semana de ${ddmm(domingo)} a ${ddmm(sabado)} (começou em ${MESES[domingo.getUTCMonth()]})`,
        primeiroDia: d.day, dias: 1,
      });
    } else {
      numero += 1;
      semanas.push({ rotulo: `${numero}ª semana`, titulo: `${numero}ª semana: ${ddmm(domingo)} a ${ddmm(sabado)}`, primeiroDia: d.day, dias: 1 });
    }
  }
  return semanas;
}
