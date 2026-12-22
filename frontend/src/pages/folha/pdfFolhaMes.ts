// PDF dos lançamentos do mês, como estão na tela da Folha: a folha completa (um bloco por tipo)
// ou um tipo só. Não leva PIX nem conta: a lista para o banco é a do adiantamento / líquidos.
import type { PayrollItemType, PayrollListItem } from "../../api/client";
import { nomeNoEnvio, textoPdf } from "../gorjeta/envioContabilidade";
import { money } from "../gorjeta/gorjetaUtils";
import { competenciaPdf } from "../gorjeta/pdfFolhaLiquidos";
import {
  type AutoTable, BEGE, CINZA, type Doc, LINHA, LISTRA, M, MARROM, TINTA, cabecalhoPdf, caixasResumo, faixaTotal, rodapePdf,
} from "../gorjeta/pdfTema";
import { reciboDoLancamento } from "./semRegistro";

export type ChaveSecao = PayrollItemType | "QUINZENA";
export type SecaoPdf = { chave: ChaveSecao; titulo: string; itens: PayrollListItem[] };

// A ordem é a do mês: vale, dia 15, dia 20, salário e depois o que acontece de vez em quando.
const SECOES: Array<{ chave: ChaveSecao; titulo: string; arquivo: string }> = [
  { chave: "VALE_TRANSPORTE", titulo: "Vale-transporte", arquivo: "vale-transporte" },
  { chave: "QUINZENA", titulo: "1ª quinzena", arquivo: "1a-quinzena" },
  { chave: "ADIANTAMENTO", titulo: "Adiantamento", arquivo: "adiantamento" },
  { chave: "SALARIO", titulo: "Salário", arquivo: "salario" },
  { chave: "DECIMO_TERCEIRO", titulo: "13º salário", arquivo: "13-salario" },
  { chave: "FERIAS", titulo: "Férias", arquivo: "ferias" },
  { chave: "RESCISAO", titulo: "Rescisão", arquivo: "rescisao" },
];

const SITUACAO: Record<PayrollListItem["status"], string> = { PAID: "Pago", OVERDUE: "Vencido", PENDING: "Pendente", CANCELED: "Cancelado" };

// A 1ª quinzena é gravada como ADIANTAMENTO; a marca nos detalhes é que separa as duas.
const chaveDoItem = (i: PayrollListItem): ChaveSecao => (reciboDoLancamento(i) === "QUINZENA" ? "QUINZENA" : i.type);

export function secoesDaFolha(itens: PayrollListItem[]): SecaoPdf[] {
  return SECOES.map(({ chave, titulo }) => ({
    chave,
    titulo,
    itens: itens
      .filter((i) => chaveDoItem(i) === chave)
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName, "pt-BR", { sensitivity: "base" })),
  })).filter((s) => s.itens.length > 0);
}

// Soma em centavos para não acumular erro de ponto flutuante.
const soma = (itens: PayrollListItem[]) => itens.reduce((a, i) => a + Math.round(Number(i.amount) * 100), 0) / 100;
const reais = (v: number) => textoPdf(money(v));
// A baixa pode sair por valor diferente do título: "Pago" é o que saiu do caixa.
const valorPago = (i: PayrollListItem) => Number(i.paidAmount ?? i.amount);
const somaPaga = (itens: PayrollListItem[]) => itens.reduce((a, i) => a + Math.round(valorPago(i) * 100), 0) / 100;
const situacao = (i: PayrollListItem) =>
  i.status === "PAID" && valorPago(i) !== Number(i.amount) ? `Pago\n${reais(valorPago(i))}` : SITUACAO[i.status];
const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "UTC" });
const plural = (n: number) => `${n} ${n === 1 ? "lançamento" : "lançamentos"}`;

function desenharSecao(doc: Doc, autoTable: AutoTable, secao: SecaoPdf, yInicial: number): number {
  const H = doc.internal.pageSize.getHeight();
  let y = yInicial;
  if (y > H - 60) { doc.addPage(); y = 20; }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...TINTA);
  doc.text(textoPdf(secao.titulo), M, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...CINZA);
  doc.text(textoPdf(plural(secao.itens.length)), M, y + 4.5);

  autoTable(doc, {
    startY: y + 7,
    margin: { left: M, right: M, top: 18, bottom: 22 },
    theme: "plain",
    showFoot: "lastPage",
    rowPageBreak: "avoid",
    styles: { font: "helvetica", fontSize: 8.6, textColor: [...TINTA], cellPadding: { top: 1.2, bottom: 1.2, left: 2.2, right: 2.2 }, valign: "middle", lineColor: [...LINHA], lineWidth: { bottom: 0.2 } },
    headStyles: { fillColor: [...MARROM], textColor: 255, fontStyle: "bold", fontSize: 8 },
    footStyles: { fillColor: [...BEGE], textColor: [...TINTA], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [...LISTRA] },
    head: [["Funcionário", "Período", "Vencimento", "Situação", "Valor"]],
    body: secao.itens.map((i) => [
      nomeNoEnvio(i.employeeName), textoPdf(i.periodLabel), dia(i.dueDate), situacao(i), reais(Number(i.amount)),
    ]),
    foot: [["Subtotal", "", "", "", reais(soma(secao.itens))]],
    columnStyles: { 0: { cellWidth: "auto" }, 1: { cellWidth: 43 }, 2: { cellWidth: 21 }, 3: { cellWidth: 25 }, 4: { cellWidth: 28, halign: "right", fontStyle: "bold" } },
    didParseCell: (d: { section: string; column: { index: number }; cell: { styles: Record<string, unknown> } }) => {
      if (d.section !== "body" && d.column.index === 4) d.cell.styles.halign = "right";
    },
  });
  return doc.lastAutoTable.finalY + 9;
}

export async function gerarPdfFolhaMes(
  itens: PayrollListItem[],
  { year, month, secao }: { year: number; month: number; secao: ChaveSecao | "TODAS" },
) {
  const secoes = secoesDaFolha(itens).filter((s) => secao === "TODAS" || s.chave === secao);
  if (secoes.length === 0) throw new Error("Nenhum lançamento deste tipo no mês.");

  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default as unknown as AutoTable;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" }) as unknown as Doc;
  const H = doc.internal.pageSize.getHeight();
  const emitido = new Date();

  const competencia = competenciaPdf(year, month);
  const config = SECOES.find((s) => s.chave === secao);
  const titulo = config ? `${config.titulo} do mês` : "Folha de pagamento";
  const lista = secoes.flatMap((s) => s.itens);
  const emAberto = lista.filter((i) => i.status !== "PAID");

  cabecalhoPdf(doc, {
    titulo,
    apoio: `Competência ${competencia}`,
    selo: emAberto.length === 0 ? { texto: "TUDO PAGO", tom: "ok" } : { texto: "HÁ PAGAMENTOS EM ABERTO", tom: "aviso" },
  });

  let y = caixasResumo(doc, 33, [
    ["Total", reais(soma(lista)), 1.5],
    ["Lançamentos", String(lista.length), 0.8],
    ["Pago", reais(somaPaga(lista.filter((i) => i.status === "PAID"))), 1.1],
    ["Em aberto", reais(soma(emAberto)), 1.1],
  ]) + 10;

  for (const s of secoes) y = desenharSecao(doc, autoTable, s, y);

  if (secoes.length > 1) {
    if (y > H - 17) { doc.addPage(); y = 23; }
    faixaTotal(doc, y - 3, `Total geral   (${plural(lista.length)})`, reais(soma(lista)));
  }

  const rodape = `${titulo} - ${competencia}`;
  rodapePdf(doc, rodape, emitido);
  doc.save(`Folha_${year}-${String(month).padStart(2, "0")}_${config?.arquivo ?? "completa"}.pdf`);
}
