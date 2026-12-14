import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { auditLog, getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { avaliacaoSchema, contratoSchema, somarDias } from "./experiencia.js";
import { avisarPrazosDeExperiencia, buscarPessoa, contratoDa, entraNaLista, indicadoresDa, linhaDa, listarExperiencias } from "./experiencia.service.js";
import { hojeEmSaoPaulo } from "./extras-comum.js";

// ─── Contrato de experiência (Pessoas → Experiência) ────────────────────────────
// Montado em /payroll/experiencia; o controle de acesso resolve pelo módulo "employee-probation".
// A decisão é só o registro: quem não continua é desligado pela tela de Rescisões.

export const experienciaRouter = Router();

const invalido = (erro: z.ZodError) => ({ message: erro.issues[0]?.message ?? "Dados inválidos." });
const paraData = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const auditoria = (request: Request) => ({ ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") || null });

async function podeEditar(request: Request) {
  const sessao = await getSessionUser(request);
  return sessao ? userHasPermission(sessao as SessionUser, "employee-probation", "edit") : false;
}

async function veSalario(request: Request) {
  const sessao = await getSessionUser(request);
  if (!sessao) return false;
  const usuario = sessao as SessionUser;
  return (await userHasPermission(usuario, "payroll", "view")) || userHasPermission(usuario, "employees", "view");
}

experienciaRouter.get("/", async (request, response) => {
  const lista = await listarExperiencias(hojeEmSaoPaulo(), await veSalario(request));
  // Os nomes de fora da lista só servem para incluir alguém, e revelam quem trabalha sem registro.
  response.json((await podeEditar(request)) ? lista : { ...lista, fora: [] });
});

experienciaRouter.get("/:employeeId/indicadores", async (request, response) => {
  const pessoa = await buscarPessoa(request.params.employeeId);
  // Faltas e atestados só de quem está em experiência.
  const indicadores = pessoa && entraNaLista(pessoa, hojeEmSaoPaulo()) ? await indicadoresDa(pessoa) : null;
  if (!indicadores) return response.status(404).json({ message: "Pessoa sem período de experiência." });
  response.json(indicadores);
});

experienciaRouter.put("/:employeeId", async (request, response) => {
  const dados = contratoSchema.safeParse(request.body);
  if (!dados.success) return response.status(400).json(invalido(dados.error));
  const sessao = await getSessionUser(request);
  if (!sessao) return response.status(401).json({ message: "Sessão expirada." });
  const pessoa = await buscarPessoa(request.params.employeeId);
  if (!pessoa) return response.status(404).json({ message: "Funcionário não encontrado." });

  const antes = contratoDa(pessoa);
  const tipo = pessoa.modality === "CLT" ? "REGISTRADO" as const : "TESTE" as const;
  if (tipo === "TESTE" && dados.data.dias2 > 0) return response.status(400).json({ message: "Teste sem registro não tem prorrogação." });
  if (antes?.derivado && antes.derivado > somarDias(dados.data.inicio, dados.data.dias1 + dados.data.dias2)) {
    return response.status(400).json({ message: "Com esse início, o prazo acaba antes da admissão no cadastro. Confira a data." });
  }
  const atual = antes?.gravado ?? null;
  const valores = {
    inicio: paraData(dados.data.inicio), dias1: dados.data.dias1, dias2: dados.data.dias2,
    inicioManual: dados.data.inicio !== antes?.derivado,
    dispensado: dados.data.dispensado ?? false, observacao: dados.data.observacao || null,
    updatedById: sessao.id, updatedByName: sessao.name,
  };
  await prisma.$transaction(async (tx) => {
    const salvo = atual
      ? await tx.experienciaContrato.update({ where: { id: atual.id }, data: valores })
      : await tx.experienciaContrato.create({ data: { employeeId: pessoa.id, tipo, ...valores } });
    await auditLog({ userId: sessao.id, action: "EXPERIENCIA_PRAZOS", entity: "ExperienciaContrato", entityId: salvo.id, previousValue: atual, newValue: dados.data, ...auditoria(request) }, tx);
  });
  avisarPrazosDeExperiencia().catch((error) => console.error("[experiencia] avisos falharam:", error));
  response.json(linhaDa((await buscarPessoa(pessoa.id))!, hojeEmSaoPaulo(), await veSalario(request)));
});

experienciaRouter.put("/:employeeId/avaliacao/:etapa", async (request, response) => {
  const etapa = z.enum(["1", "2"]).safeParse(request.params.etapa);
  if (!etapa.success) return response.status(400).json({ message: "Etapa inválida." });
  const dados = avaliacaoSchema.safeParse(request.body);
  if (!dados.success) return response.status(400).json(invalido(dados.error));
  const sessao = await getSessionUser(request);
  if (!sessao) return response.status(401).json({ message: "Sessão expirada." });
  const pessoa = await buscarPessoa(request.params.employeeId);
  const contrato = pessoa ? contratoDa(pessoa) : null;
  if (!pessoa || !contrato) return response.status(404).json({ message: "Pessoa sem período de experiência." });

  const numero = Number(etapa.data);
  const ultima = contrato.dias2 > 0 ? 2 : 1;
  if (numero > ultima) return response.status(400).json({ message: "Este contrato não tem prorrogação." });
  const { decisao } = dados.data;
  if (decisao === "PRORROGAR" && numero === ultima) return response.status(400).json({ message: "Não há outra prorrogação: efetive ou encerre." });
  if (decisao === "EFETIVAR" && numero < ultima) return response.status(400).json({ message: "No primeiro período, a decisão é prorrogar ou encerrar." });

  const valores = {
    pontualidade: dados.data.pontualidade ?? null, qualidade: dados.data.qualidade ?? null,
    equipe: dados.data.equipe ?? null, postura: dados.data.postura ?? null,
    comentario: dados.data.comentario || null, decisao: decisao ?? null,
    authorId: sessao.id, authorName: sessao.name,
  };
  await prisma.$transaction(async (tx) => {
    const atual = contrato.gravado;
    const contratoId = atual?.id ?? (await tx.experienciaContrato.create({
      data: {
        employeeId: pessoa.id, tipo: contrato.tipo, inicio: paraData(contrato.inicio), dias1: contrato.dias1, dias2: contrato.dias2,
        updatedById: sessao.id, updatedByName: sessao.name,
      },
    })).id;
    const anterior = atual?.avaliacoes.find((a) => a.etapa === numero) ?? null;
    const salva = await tx.experienciaAvaliacao.upsert({
      where: { contratoId_etapa: { contratoId, etapa: numero } },
      create: { contratoId, etapa: numero, ...valores },
      update: valores,
    });
    await auditLog({ userId: sessao.id, action: "EXPERIENCIA_AVALIACAO", entity: "ExperienciaAvaliacao", entityId: salva.id, previousValue: anterior, newValue: valores, ...auditoria(request) }, tx);
  });
  response.json(linhaDa((await buscarPessoa(pessoa.id))!, hojeEmSaoPaulo(), await veSalario(request)));
});
