import { prisma } from "../../config/database.js";
import { userHasPermission } from "../security/menu-permissions.js";
import type { SessionUser } from "../security/security-utils.js";
import { notifyUsers } from "../avisos/notifications.service.js";
import { hojeEmSaoPaulo } from "./extras-comum.js";
import { apelidoDe, nomeCompleto } from "./nomes.js";
import { apurarMes } from "./ponto.service.js";
import {
  PADRAO, decidirAte, diasEntre, indenizacaoAntecipada, marcoDoAviso, situacaoDoContrato, somarDias, type Decisao, type Etapa,
} from "./experiencia.js";

// Quem entra sozinho na lista: admitido há no máximo tantos dias (90 de experiência + 30 para ver o desfecho).
const JANELA_DIAS = 120;

const isoDia = (d: Date) => d.toISOString().slice(0, 10);
const paraData = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const selecao = {
  id: true, firstName: true, lastName: true, displayName: true, position: true, sector: true, modality: true,
  admissionDate: true, admissaoCarteira: true, inicioGorjeta: true, terminationDate: true, baseSalary: true, isActive: true,
  vinculos: { where: { deletedAt: null, saida: { not: null } }, select: { saida: true } },
  contratosExperiencia: { orderBy: { inicio: "desc" as const }, include: { avaliacoes: { orderBy: { etapa: "asc" as const } } } },
};

function buscarPessoas(where: { id?: string }) {
  return prisma.employee.findMany({ where: { deletedAt: null, ...where }, select: selecao });
}

type Pessoa = Awaited<ReturnType<typeof buscarPessoas>>[number];

/** Última saída anterior a `data`: quem voltou depois dela começa um vínculo novo. */
function saidaAntesDe(p: Pessoa, data: string): string | null {
  const saidas = (p.vinculos ?? []).flatMap((v) => (v.saida && isoDia(v.saida) < data ? [isoDia(v.saida)] : []));
  return saidas.sort().at(-1) ?? null;
}

/**
 * O contrato que vale: o gravado ou, sem ele, o calculado pela admissão com o prazo padrão. Linha gravada de outro
 * vínculo (era teste e foi registrado, ou saiu e voltou depois do prazo) fica como histórico e não vale mais.
 */
export function contratoDa(p: Pessoa) {
  const tipo = p.modality === "CLT" ? "REGISTRADO" as const : "TESTE" as const;
  const data = tipo === "REGISTRADO" ? p.admissaoCarteira ?? p.admissionDate : p.admissionDate;
  const derivado = data ? isoDia(data) : null;
  const saida = derivado ? saidaAntesDe(p, derivado) : null;
  const gravado = p.contratosExperiencia.find(
    (c) => c.tipo === tipo
      && !(derivado && derivado > somarDias(isoDia(c.inicio), c.dias1 + c.dias2))
      // Decisão do vínculo anterior não vale para quem foi readmitido.
      && !(saida && isoDia(c.inicio) <= saida),
  );
  if (gravado) {
    // Sem data escolhida à mão, vale a do cadastro: o registro em carteira costuma chegar depois.
    const inicio = gravado.inicioManual ? isoDia(gravado.inicio) : derivado ?? isoDia(gravado.inicio);
    return {
      tipo, inicio, derivado, dias1: gravado.dias1, dias2: gravado.dias2, dispensado: gravado.dispensado,
      observacao: gravado.observacao, ajustado: true, gravado,
    };
  }
  if (!derivado) return null;
  const dias = tipo === "REGISTRADO" ? PADRAO : { dias1: PADRAO.dias1, dias2: 0 };
  return { tipo, inicio: derivado, derivado, ...dias, dispensado: false, observacao: null, ajustado: false, gravado: null };
}

export function entraNaLista(p: Pessoa, hoje: string): boolean {
  const contrato = contratoDa(p);
  // Inativado sem data de saída não tem prazo para cuidar.
  if (!contrato || (!p.isActive && !p.terminationDate)) return false;
  // Teste sem registro que o dono já colocou na gorjeta está decidido, mesmo com nota gravada.
  const naGorjeta = p.inicioGorjeta && isoDia(p.inicioGorjeta) <= hoje && isoDia(p.inicioGorjeta) >= contrato.inicio;
  const vaiSair = contrato.gravado?.avaliacoes.some((a) => a.decisao === "ENCERRAR");
  if (contrato.tipo === "TESTE" && naGorjeta && !vaiSair) return false;
  return contrato.ajustado || diasEntre(contrato.inicio, hoje) <= JANELA_DIAS;
}

// A estimativa de indenização revela o salário: só vai para quem já pode vê-lo (`comSalario`).
export function linhaDa(p: Pessoa, hoje: string, comSalario = false) {
  const calculado = contratoDa(p);
  if (!calculado) return null;
  const { gravado, derivado: _derivado, ...contrato } = calculado;
  const avaliacoes = gravado?.avaliacoes ?? [];
  const decisoes = Object.fromEntries(avaliacoes.map((a) => [a.etapa, a.decisao as Decisao | null])) as Partial<Record<Etapa, Decisao | null>>;
  const situacao = situacaoDoContrato({
    ...contrato, hoje, decisoes, desligamento: p.terminationDate ? isoDia(p.terminationDate) : null,
  });
  const inicioReal = p.admissionDate ? isoDia(p.admissionDate) : null;
  const salario = comSalario && p.baseSalary && !contrato.dispensado ? Number(p.baseSalary) : null;
  return {
    employeeId: p.id,
    nome: nomeCompleto(p),
    apelido: apelidoDe(p),
    cargo: p.position,
    setor: p.sector,
    ...contrato,
    ...situacao,
    // Trabalhou antes do registro: a contabilidade precisa saber, porque a experiência pode ser contestada.
    diasAntesDoRegistro: contrato.tipo === "REGISTRADO" && inicioReal && inicioReal < contrato.inicio ? diasEntre(inicioReal, contrato.inicio) : 0,
    indenizacaoSeDesligarHoje: contrato.tipo === "REGISTRADO" ? indenizacaoAntecipada(salario, situacao.diasRestantes) : null,
    desligamento: p.terminationDate ? isoDia(p.terminationDate) : null,
    saidaAnterior: saidaAntesDe(p, contrato.inicio),
    avaliacoes: avaliacoes.map((a) => ({
      etapa: a.etapa as Etapa, pontualidade: a.pontualidade, qualidade: a.qualidade, equipe: a.equipe, postura: a.postura,
      comentario: a.comentario, decisao: a.decisao, autor: a.authorName, em: a.updatedAt.toISOString(),
    })),
  };
}

export type LinhaExperiencia = NonNullable<ReturnType<typeof linhaDa>>;

export async function listarExperiencias(hoje = hojeEmSaoPaulo(), comSalario = false) {
  const pessoas = await buscarPessoas({});
  const linhas = pessoas.filter((p) => entraNaLista(p, hoje)).map((p) => linhaDa(p, hoje, comSalario)!);
  const fora = pessoas
    .filter((p) => p.isActive && !p.terminationDate && !entraNaLista(p, hoje))
    .map((p) => ({ employeeId: p.id, nome: nomeCompleto(p), tipo: p.modality === "CLT" ? "REGISTRADO" : "TESTE" }));
  return {
    hoje,
    linhas: linhas.sort((a, b) => a.fim.localeCompare(b.fim) || a.nome.localeCompare(b.nome, "pt-BR")),
    fora: fora.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  };
}

export async function buscarPessoa(employeeId: string) {
  return (await buscarPessoas({ id: employeeId }))[0] ?? null;
}

function mesesEntre(de: string, ate: string) {
  const meses: Array<{ ano: number; mes: number }> = [];
  let [ano, mes] = de.split("-").map(Number);
  const [anoFim, mesFim] = ate.split("-").map(Number);
  while (ano < anoFim || (ano === anoFim && mes <= mesFim)) {
    meses.push({ ano, mes });
    mes += 1;
    if (mes > 12) { mes = 1; ano += 1; }
  }
  return meses;
}

/** O que o sistema já registrou sobre a pessoa desde o início da experiência. */
export async function indicadoresDa(p: Pessoa, hoje = hojeEmSaoPaulo()) {
  const contrato = contratoDa(p);
  if (!contrato) return null;
  const teto = somarDias(contrato.inicio, contrato.dias1 + contrato.dias2);
  const ate = hoje < teto ? hoje : teto;
  const periodo = { gte: paraData(contrato.inicio), lte: paraData(ate) };
  const [escala, ocorrencias] = await Promise.all([
    prisma.employeeScheduleDay.findMany({ where: { employeeId: p.id, date: periodo, type: { in: ["FALTA", "ATESTADO"] } }, select: { date: true, type: true } }),
    prisma.ocorrencia.findMany({
      where: { employeeId: p.id, data: periodo, canceledAt: null }, orderBy: { data: "desc" },
      select: { data: true, descricao: true, tipo: { select: { nome: true } } },
    }),
  ]);
  // Um mês por vez: cada apuração consulta a empresa inteira e o plano do banco tem poucas conexões.
  const meses: Awaited<ReturnType<typeof apurarMes>>[] = [];
  for (const { ano, mes } of mesesEntre(contrato.inicio, ate)) meses.push(await apurarMes(ano, mes));
  const diasDoPonto = meses
    .flatMap((linhas) => linhas.find((l) => l.employeeId === p.id)?.periodo.dias ?? [])
    .filter((d) => d.data >= contrato.inicio && d.data <= ate);
  const atrasos = diasDoPonto.filter((d) => d.atrasoMin > 0);
  const datas = (tipo: string) => escala.filter((d) => d.type === tipo).map((d) => isoDia(d.date)).sort();
  return {
    de: contrato.inicio,
    ate,
    faltas: datas("FALTA"),
    atestados: datas("ATESTADO"),
    // Sem nenhum dia apurado não há como dizer "zero atrasos".
    atrasos: diasDoPonto.length === 0 ? null : { dias: atrasos.length, minutos: atrasos.reduce((s, d) => s + d.atrasoMin, 0) },
    ocorrencias: ocorrencias.map((o) => ({ data: isoDia(o.data), tipo: o.tipo.nome, descricao: o.descricao })),
  };
}

const dataBr = (iso: string) => iso.split("-").reverse().join("/");

function textoDoAviso(l: LinhaExperiencia, marco: string, hoje: string) {
  const nome = l.apelido ?? l.nome;
  const oQue = l.tipo === "TESTE" ? "o período de teste (sem registro)" : l.etapa === 2 ? "a prorrogação da experiência" : "a experiência";
  const OQue = oQue.charAt(0).toUpperCase() + oQue.slice(1);
  if (l.decisao === "ENCERRAR" && marco === "vencido") {
    return { title: `${nome}: prazo venceu sem rescisão lançada`, body: `A decisão foi não continuar, mas ${oQue} terminou em ${dataBr(l.fim)} sem rescisão lançada. O contrato pode ter passado a prazo indeterminado: fale com a contabilidade.` };
  }
  if (l.decisao === "ENCERRAR") {
    return { title: `${nome}: falta lançar a rescisão`, body: `A decisão foi não continuar e ${oQue} termina em ${dataBr(l.fim)}. Lance a rescisão até ${dataBr(l.decidirAte)}.` };
  }
  if (l.situacao === "VENCIDO" && l.etapa === 1 && l.fim2 && !l.decisao) {
    return { title: `${nome}: confirme a prorrogação`, body: `O primeiro período terminou em ${dataBr(l.fim)} sem prorrogação registrada. Se ela foi assinada, registre e decida antes de ${dataBr(decidirAte(l.fim2))}; se não, fale com a contabilidade.` };
  }
  if (marco === "vencido") {
    return { title: `${nome}: prazo venceu sem decisão`, body: `${OQue} terminou em ${dataBr(l.fim)} e não há decisão registrada. Confira a situação com a contabilidade.` };
  }
  // Fim em fim de semana ou feriado: entre o último dia útil e o fim, "é hoje" seria mentira.
  if (marco === "0" && hoje > l.decidirAte) {
    return { title: `${nome}: o último dia útil para decidir já passou`, body: `Era ${dataBr(l.decidirAte)} e ${oQue} termina em ${dataBr(l.fim)}. Fale agora com a contabilidade.` };
  }
  const quando = marco === "0" ? "é hoje o último dia para decidir" : `decidir até ${dataBr(l.decidirAte)}`;
  // Sem o número do lembrete os três avisos ficariam idênticos no sino.
  const lembrete = marco === "0" ? "" : ` Lembrete de ${marco} dias.`;
  return { title: `${nome}: ${quando}`, body: `${OQue} termina em ${dataBr(l.fim)}. Avalie se vale a pena ficar com a pessoa.${lembrete}` };
}

async function quemRecebe(): Promise<string[]> {
  const usuarios = await prisma.user.findMany({ where: { isActive: true }, select: { id: true, role: true } });
  const pode = await Promise.all(usuarios.map((u) => userHasPermission(u as Pick<SessionUser, "id" | "role">, "employee-probation", "view")));
  return usuarios.filter((_, i) => pode[i]).map((u) => u.id);
}

/** Cria os avisos do dia. Cada pessoa, prazo e marco gera um aviso só (dedupeKey); quem ganhou acesso depois entra nele. */
export async function avisarPrazosDeExperiencia(hoje = hojeEmSaoPaulo()): Promise<number> {
  const { linhas } = await listarExperiencias(hoje);
  const pendentes = linhas.flatMap((l) => {
    const marco = marcoDoAviso(l, hoje);
    return marco ? [{ l, marco }] : [];
  });
  if (pendentes.length === 0) return 0;
  const userIds = await quemRecebe();
  if (userIds.length === 0) return 0;

  let criados = 0;
  for (const { l, marco } of pendentes) {
    const atrasado = marco === "0" && hoje > l.decidirAte ? ":passou" : "";
    const dedupeKey = `experiencia:${l.employeeId}:${l.fim}:${marco}${atrasado}${l.decisao === "ENCERRAR" ? ":rescisao" : l.situacao === "VENCIDO" && l.etapa === 1 && l.fim2 ? ":confirmar" : ""}`;
    // Outra rodada pode gravar o mesmo aviso ao mesmo tempo: a chave recusa e os demais seguem.
    const criado = await prisma.$transaction(async (tx) => {
      const existente = await tx.notification.findUnique({ where: { dedupeKey }, select: { id: true } });
      if (existente) {
        // Rotina liberada depois que o aviso nasceu: o prazo continua aberto e a pessoa também precisa saber.
        await tx.notificationRecipient.createMany({
          data: userIds.map((userId) => ({ notificationId: existente.id, userId })), skipDuplicates: true,
        });
        return null;
      }
      return notifyUsers(tx, {
        ...textoDoAviso(l, marco, hoje),
        type: "DEADLINE",
        priority: marco === "30" || marco === "15" ? "HIGHLIGHT" : "CRITICAL",
        link: "/modulo/employee-probation",
        moduleKey: "employee-probation",
        userIds,
        createdById: null,
        dedupeKey,
      });
    }).catch((error) => {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return null;
    });
    if (criado) criados += 1;
  }
  return criados;
}

const PRIMEIRA_RODADA_MS = 60 * 1000;
const INTERVALO_MS = 60 * 60 * 1000;
let timer: ReturnType<typeof setTimeout> | null = null;

function agendar(atraso: number): void {
  timer = setTimeout(() => {
    avisarPrazosDeExperiencia()
      .catch((error) => console.error("[experiencia] avisos falharam:", error instanceof Error ? error.message : error))
      .finally(() => agendar(INTERVALO_MS));
  }, atraso);
  timer.unref?.();
}

/** Chamado no boot (server.ts). O servidor que dorme confere de novo ao acordar. */
export function iniciarAvisosDeExperiencia(): void {
  if (timer) return;
  agendar(PRIMEIRA_RODADA_MS);
}
