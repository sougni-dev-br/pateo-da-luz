// Junta, para um mês, o Ponto, a apuração da gorjeta (lista de pagamento), os extratos da folha e o banco de horas.
// Só lê. As regras da comparação estão em horas-extras-controle.ts.

import { prisma } from "../../config/database.js";
import { cadastrosVigentesEmDatas } from "./cadastro-historico.service.js";
import {
  type Horas, type Situacao, extratosVigentes, lotesDoBanco, rubricasDeHoras, situacaoDaPessoa, vencimentoDoLote,
} from "./horas-extras-controle.js";
import { minutosValidos } from "./hora-extra.js";
import { nomeCompleto } from "./nomes.js";
import { apurarMes } from "./ponto.service.js";

export interface LinhaControle {
  employeeId: string;
  nome: string;
  clt: boolean;
  situacao: Situacao;
  motivos: string[];
  ponto: (Horas & { fechado: boolean }) | null;
  lista: (Horas & { fechada: boolean }) | null;
  extrato: Horas | null;
  /** CLT cuja empresa ainda não teve o extrato do mês importado. */
  aguardaExtrato: boolean;
  /** Saldo do banco no último Ponto fechado até o mês (null = nunca fechou). Negativo = devendo. */
  banco: { saldoMin: number; mes: string; creditoMaisAntigo: { mes: string; minutos: number; vence: string } | null } | null;
}

export interface ControleHorasExtras {
  year: number;
  month: number;
  haExtratoDoMes: boolean;
  /** Pessoas do extrato com horas e sem vínculo com o cadastro: não entram na comparação. */
  semVinculo: string[];
  pessoas: LinhaControle[];
}

const chaveMes = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;

const digitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

async function horasDosExtratos(year: number, month: number) {
  const extratos = await prisma.rhExtract.findMany({
    // Registro antigo sem as pessoas detalhadas não serve de conferência.
    where: { competenceYear: year, competenceMonth: month, calculo: "MENSAL", pessoas: { some: {} } },
    select: {
      empresa: true, cnpj: true, companyId: true, createdAt: true,
      pessoas: { select: { employeeId: true, nome: true, matricula: true, rubricas: { select: { descricao: true, tipo: true, referencia: true } } } },
    },
  });
  const pessoas = extratosVigentes(extratos.flatMap((e) => e.pessoas.map((p) => ({
    employeeId: p.employeeId, nome: p.nome, matricula: p.matricula, empresa: e.empresa, cnpj: e.cnpj, importadoEm: e.createdAt.toISOString(),
    rubricas: p.rubricas.map((r) => ({ descricao: r.descricao, tipo: r.tipo, referencia: r.referencia == null ? null : Number(r.referencia) })),
  }))));
  const porPessoa = new Map<string, Horas>();
  const semVinculo = new Set<string>();
  for (const p of pessoas) {
    const h = rubricasDeHoras(p.rubricas);
    if (!p.employeeId) {
      if (h.extraMin + h.noturnoMin > 0) semVinculo.add(p.nome);
      continue;
    }
    const antes = porPessoa.get(p.employeeId) ?? { extraMin: 0, noturnoMin: 0 };
    porPessoa.set(p.employeeId, { extraMin: antes.extraMin + h.extraMin, noturnoMin: antes.noturnoMin + h.noturnoMin });
  }
  const empresas = new Set(extratos.flatMap((e) => (e.companyId ? [e.companyId] : [])));
  const cnpjs = new Set(extratos.map((e) => digitos(e.cnpj)).filter(Boolean));
  // Sem empresa no cadastro não dá para saber qual extrato esperar: basta haver algum.
  const temExtratoDa = (companyId: string | null, cnpj: string | null) =>
    extratos.length > 0 && (!companyId || empresas.has(companyId) || (digitos(cnpj) !== "" && cnpjs.has(digitos(cnpj))));
  return { haExtratoDoMes: extratos.length > 0, temExtratoDa, porPessoa, semVinculo: [...semVinculo].sort() };
}

// Fechado vale o que foi guardado, mesmo que o cadastro mude depois. Aberto só conta quando já há batida no mês.
async function horasDoPonto(year: number, month: number) {
  const intervalo = { gte: new Date(Date.UTC(year, month - 1, 1)), lte: new Date(Date.UTC(year, month, 0)) };
  const [linhas, fechados, dias] = await Promise.all([
    apurarMes(year, month),
    prisma.pontoFechamento.findMany({ where: { year, month, status: "FECHADO" }, select: { employeeId: true, extraAPagarMin: true, noturnoMin: true } }),
    prisma.pontoDia.findMany({ where: { date: intervalo, marcacoes: { isEmpty: false } }, select: { employeeId: true }, distinct: ["employeeId"] }),
  ]);
  const comBatida = new Set(dias.map((d) => d.employeeId));
  const ponto = new Map<string, Horas & { fechado: boolean }>(
    linhas.filter((l) => !l.semJornada && comBatida.has(l.employeeId))
      .map((l) => [l.employeeId, { fechado: false, extraMin: l.resumo.extraAPagarMin, noturnoMin: l.resumo.noturnoMin }]),
  );
  for (const f of fechados) ponto.set(f.employeeId, { fechado: true, extraMin: f.extraAPagarMin, noturnoMin: f.noturnoMin });
  return ponto;
}

async function horasDaLista(year: number, month: number) {
  const periodo = await prisma.tipPeriod.findUnique({
    where: { competenceYear_competenceMonth: { competenceYear: year, competenceMonth: month } },
    select: { status: true, participants: { select: { employeeId: true, horaExtra: true, adicionalNoturno: true } } },
  });
  const fechada = periodo?.status === "CLOSED";
  return {
    fechada,
    porPessoa: new Map((periodo?.participants ?? []).map((p) => [
      p.employeeId, { fechada, extraMin: minutosValidos(p.horaExtra), noturnoMin: minutosValidos(p.adicionalNoturno) },
    ])),
  };
}

async function bancoAte(ids: string[], year: number, month: number) {
  const fechamentos = await prisma.pontoFechamento.findMany({
    where: { employeeId: { in: ids }, status: "FECHADO", OR: [{ year: { lt: year } }, { year, month: { lte: month } }] },
    orderBy: [{ year: "asc" }, { month: "asc" }],
    select: { employeeId: true, year: true, month: true, saldoInicialMin: true, saldoFinalMin: true, atrasoMin: true, debitoFolgaMin: true },
  });
  const porPessoa = new Map<string, typeof fechamentos>();
  for (const f of fechamentos) porPessoa.set(f.employeeId, [...(porPessoa.get(f.employeeId) ?? []), f]);
  return new Map<string, LinhaControle["banco"]>([...porPessoa].map(([id, meses]) => {
    const ultimo = meses[meses.length - 1];
    const lote = lotesDoBanco(meses.map((m) => ({ ...m, debitoMin: m.atrasoMin + m.debitoFolgaMin })))[0];
    return [id, {
      saldoMin: ultimo.saldoFinalMin,
      mes: chaveMes(ultimo.year, ultimo.month),
      creditoMaisAntigo: lote ? { mes: chaveMes(lote.year, lote.month), minutos: lote.minutos, vence: vencimentoDoLote(lote) } : null,
    }];
  }));
}

function pontosDeAtencao(c: { terminationDate: Date | null; admissaoCarteira: Date | null }, inicio: Date, fim: Date): string[] {
  const dentro = (d: Date | null, desde: Date) => d !== null && d >= desde && d <= fim;
  const segundoDia = new Date(inicio.getTime() + 86_400_000);
  return [
    ...(dentro(c.terminationDate, inicio) ? ["Desligado no mês: confira na rescisão se as horas foram pagas."] : []),
    ...(dentro(c.admissaoCarteira, segundoDia) ? ["Registrado no meio do mês: parte das horas pode ser de antes do registro."] : []),
  ];
}

export async function controleDeHorasExtras(year: number, month: number): Promise<ControleHorasExtras> {
  const [ponto, lista, extratos] = await Promise.all([horasDoPonto(year, month), horasDaLista(year, month), horasDosExtratos(year, month)]);
  const ids = [...new Set([...ponto.keys(), ...lista.porPessoa.keys(), ...extratos.porPessoa.keys()])];
  const [cadastros, listaDeEmpresas] = await Promise.all([
    prisma.employee.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, firstName: true, lastName: true, displayName: true, modality: true, companyId: true,
        terminationDate: true, admissaoCarteira: true,
      },
    }),
    prisma.company.findMany({ select: { id: true, cnpj: true } }),
  ]);
  const cnpjDa = new Map(listaDeEmpresas.map((e) => [e.id, e.cnpj]));
  // CLT ou não, e a empresa, são os que valiam no fim do mês.
  const inicioDoMes = new Date(Date.UTC(year, month - 1, 1));
  const fimDoMes = new Date(Date.UTC(year, month, 0));
  const { fim: vigentes } = await cadastrosVigentesEmDatas(cadastros, { fim: () => fimDoMes });
  const banco = await bancoAte(ids, year, month);

  const pessoas = cadastros.map((c): LinhaControle => {
    const vigente = vigentes.get(c.id) ?? c;
    const clt = vigente.modality === "CLT";
    const extrato = extratos.porPessoa.get(c.id) ?? null;
    const entrada = {
      clt,
      ponto: ponto.get(c.id) ?? null,
      lista: lista.porPessoa.get(c.id) ?? null,
      listaFechada: lista.fechada,
      haExtratoDoMes: extrato !== null || extratos.temExtratoDa(vigente.companyId, cnpjDa.get(vigente.companyId ?? "") ?? null),
      extrato,
      atencao: pontosDeAtencao(c, inicioDoMes, fimDoMes),
    };
    return {
      employeeId: c.id,
      nome: c.displayName?.trim() || nomeCompleto(c),
      clt,
      ...situacaoDaPessoa(entrada),
      ponto: entrada.ponto,
      lista: entrada.lista,
      extrato,
      aguardaExtrato: clt && !entrada.haExtratoDoMes,
      banco: banco.get(c.id) ?? null,
    };
  })
    // Quem não tem hora nenhuma nem saldo no banco só encheria a tela.
    .filter((p) => p.situacao !== "SEM_HORAS" || (p.banco?.saldoMin ?? 0) !== 0)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  return { year, month, haExtratoDoMes: extratos.haExtratoDoMes, semVinculo: extratos.semVinculo, pessoas };
}
