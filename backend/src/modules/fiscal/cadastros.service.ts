// Cadastros fiscais da NFC-e (Fase 2 a): emitente, certificado A1, CSC, cadastro fiscal do produto, tabela de
// tributos aproximados e credenciadoras. Nada aqui emite nota. Segredos entram cifrados e nunca saem pela API.
import { randomUUID } from "node:crypto";

import { Prisma, type FiscalAmbiente, type FiscalCrt } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { ponte } from "../pdv/erp/ponte.js";
import { nomesDasCategorias } from "../pdv/categorias.service.js";
import { conflito, ErroDoPdv, invalido, naoEncontrado, violouUnico, type Autor } from "../pdv/pdv.erros.js";
import { auditar } from "../pdv/trilha.service.js";
import { lerCertificado, CertificadoInvalido } from "./certificado.js";
import { ChaveMestraAusente, chaveMestraConfigurada, cifrar } from "./cifra.js";
import { pendenciasFiscais, type CamposFiscais } from "./completude.js";

const DIA_MS = 24 * 60 * 60 * 1000;

/** Qual índice único barrou (a mensagem muda: CNPJ repetido x outra pessoa salvando ao mesmo tempo). */
const indiceViolado = (erro: unknown, coluna: string) => {
  const alvo = (erro as { meta?: { target?: unknown } }).meta?.target;
  return Array.isArray(alvo) ? alvo.includes(coluna) : String(alvo ?? "").includes(coluna);
};
const AVISO_VENCIMENTO_DIAS = 30;

/** Produção só com a liberação explícita no servidor (FISCAL_PRODUCAO_LIBERADA=sim), além das conferências. */
export const producaoLiberada = () => process.env.FISCAL_PRODUCAO_LIBERADA?.trim().toLowerCase() === "sim";

// Desde a A1 (g), a trilha do fiscal é a do PDV (PdvAuditoria, com cópia no AuditLog): a pessoa fica em pessoaId.
async function registrar(autor: Autor, action: string, entity: string, entityId: string, newValue: unknown) {
  await auditar(autor, { acao: action, entidade: entity, entidadeId: entityId, depois: newValue });
}

/** Sem a chave mestra não há como guardar segredo: responde explicando, em vez de erro genérico. */
function comChave<T>(acao: () => T): T {
  try {
    return acao();
  } catch (erro) {
    if (erro instanceof ChaveMestraAusente) throw new ErroDoPdv(503, `${erro.message} Peça ao responsável pelo servidor.`);
    throw erro;
  }
}

/** Raiz do CNPJ (8 primeiros dígitos): o certificado da matriz assina pelas filiais. */
const raiz = (cnpj: string) => cnpj.slice(0, 8);
const diasAte = (data: Date, agora = new Date()) => Math.floor((data.getTime() - agora.getTime()) / DIA_MS);

// ── Leitura ─────────────────────────────────────────────────────────────────
function emitenteVisivel(e: Awaited<ReturnType<typeof prisma.fiscalEmitente.findUnique>>) {
  if (!e) return null;
  const { cscHomologacaoCifrado, cscProducaoCifrado, empresaErpId, ...resto } = e;
  // A resposta mantém o nome de antes (companyId): o nome novo existe só no Prisma.
  return {
    ...resto, companyId: empresaErpId, cscHomologacaoConfigurado: Boolean(cscHomologacaoCifrado), cscProducaoConfigurado: Boolean(cscProducaoCifrado),
  };
}

const certificadoVisivel = (c: { id: string; titular: string; cnpj: string; validoDe: Date; validoAte: Date; impressaoDigital: string; createdAt: Date }) => {
  const dias = diasAte(c.validoAte);
  return {
    id: c.id, titular: c.titular, cnpj: c.cnpj, validoDe: c.validoDe, validoAte: c.validoAte, impressaoDigital: c.impressaoDigital,
    enviadoEm: c.createdAt, diasParaVencer: dias, vencido: dias < 0, venceEmBreve: dias >= 0 && dias <= AVISO_VENCIMENTO_DIAS,
  };
};

const SELECAO_CERTIFICADO = { id: true, titular: true, cnpj: true, validoDe: true, validoAte: true, impressaoDigital: true, createdAt: true } as const;

async function versaoDosTributos() {
  const ultima = await prisma.fiscalTributoAproximado.findFirst({ orderBy: { importadoEm: "desc" }, select: { versao: true } });
  if (!ultima) return null;
  const [linhas, faixa] = await Promise.all([
    prisma.fiscalTributoAproximado.count({ where: { versao: ultima.versao } }),
    prisma.fiscalTributoAproximado.findFirst({
      where: { versao: ultima.versao }, select: { fonte: true, vigenciaInicio: true, vigenciaFim: true, importadoEm: true }, orderBy: { importadoEm: "desc" },
    }),
  ]);
  // Hoje em São Paulo (en-CA dá AAAA-MM-DD): em UTC, depois das 21h a tabela "venceria" um dia antes.
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const fim = faixa?.vigenciaFim.toISOString().slice(0, 10) ?? null;
  return { versao: ultima.versao, linhas, ...faixa, vigente: fim !== null && fim >= hoje };
}

export async function cadastrosFiscais() {
  const [emitente, certificado, credenciadoras, maquininhas, empresas, produtos, tributos, configuracao] = await Promise.all([
    prisma.fiscalEmitente.findUnique({ where: { id: "unico" } }),
    prisma.fiscalCertificado.findFirst({ where: { ativo: true }, select: SELECAO_CERTIFICADO }),
    prisma.pdvCredenciadora.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }] }),
    prisma.pdvMaquininha.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }] }),
    ponte().empresasAtivas(),
    produtosFiscais({ situacao: "todos" }),
    versaoDosTributos(),
    prisma.pdvConfiguracao.findUnique({ where: { id: "unica" }, select: { emitirNfce: true } }),
  ]);
  const completos = produtos.filter((p) => p.completo).length;
  return {
    emitente: emitenteVisivel(emitente),
    certificado: certificado && certificadoVisivel(certificado),
    credenciadoras,
    maquininhas,
    empresas,
    produtos: { ativos: produtos.filter((p) => p.ativo).length, completos, incompletos: produtos.filter((p) => p.ativo && !p.completo).length },
    tributos,
    chaveMestraConfigurada: chaveMestraConfigurada(),
    producaoLiberada: producaoLiberada(),
    emitirNfce: Boolean(configuracao?.emitirNfce),
    // Sem ERP (servidor da loja), o emitente não se liga a uma empresa do cadastro.
    temErp: ponte().temErp,
  };
}

// ── Emitente ────────────────────────────────────────────────────────────────
export type EmitenteEntrada = {
  /** Empresa do cadastro do ERP. Obrigatória com ERP; sem ERP, fica vazia. */
  companyId?: string | null; cnpj: string; inscricaoEstadual: string; razaoSocial: string; nomeFantasia?: string | null;
  logradouro: string; numero: string; complemento?: string | null; bairro: string; codigoMunicipio: string; municipio: string;
  uf: string; cep: string; telefone?: string | null; crt: FiscalCrt; ambiente: FiscalAmbiente; serieNfce: number;
  taxaServicoNaNota: "FORA_DA_NOTA" | "OUTRAS_DESPESAS";
};

/** Produção exige: liberação no servidor, certificado válido do mesmo CNPJ e CSC de produção. */
async function conferirProducao(dados: EmitenteEntrada, atual: { cscProducaoCifrado: string | null } | null) {
  if (!producaoLiberada()) {
    throw invalido("A emissão em produção ainda não foi liberada no servidor. Use homologação.");
  }
  const certificado = await prisma.fiscalCertificado.findFirst({ where: { ativo: true }, select: { cnpj: true, validoAte: true } });
  if (!certificado) throw invalido("Para produção, envie antes o certificado A1.");
  if (certificado.validoAte <= new Date()) throw invalido("O certificado está vencido. Envie um certificado válido antes de ir para produção.");
  if (raiz(certificado.cnpj) !== raiz(dados.cnpj)) throw invalido("O certificado é de outro CNPJ.");
  if (!atual?.cscProducaoCifrado) throw invalido("Para produção, cadastre antes o CSC de produção.");
}

/** Com ERP, a empresa é obrigatória e tem de estar ativa no cadastro. Sem ERP, o emitente fica sem empresa (K3). */
async function empresaDoEmitente(companyId: string | null | undefined) {
  if (!ponte().temErp) return null;
  if (!companyId || !(await ponte().empresaAtiva(companyId))) throw invalido("Escolha uma empresa ativa do cadastro.");
  return companyId;
}

export async function salvarEmitente(dados: EmitenteEntrada, autor: Autor) {
  const empresaErpId = await empresaDoEmitente(dados.companyId);
  const atual = await prisma.fiscalEmitente.findUnique({ where: { id: "unico" } });
  if (dados.ambiente === "PRODUCAO") await conferirProducao(dados, atual);
  const certificado = await prisma.fiscalCertificado.findFirst({ where: { ativo: true }, select: { cnpj: true } });
  if (certificado && raiz(certificado.cnpj) !== raiz(dados.cnpj)) {
    throw invalido("O certificado ativo é de outro CNPJ. Envie o certificado da nova empresa antes de trocar o CNPJ.");
  }
  const { companyId: _empresa, ...semEmpresa } = dados;
  const campos = {
    ...semEmpresa, empresaErpId, nomeFantasia: dados.nomeFantasia ?? null, complemento: dados.complemento ?? null, telefone: dados.telefone ?? null,
    atualizadoPorId: autor.userId,
  };
  const salvo = await prisma.fiscalEmitente.upsert({ where: { id: "unico" }, create: { id: "unico", ...campos }, update: campos });
  await registrar(autor, atual ? "FISCAL_EMITENTE_ALTERADO" : "FISCAL_EMITENTE_CRIADO", "FiscalEmitente", "unico", {
    antes: atual && emitenteVisivel(atual), depois: emitenteVisivel(salvo),
  });
  return emitenteVisivel(salvo);
}

// ── Certificado A1 ──────────────────────────────────────────────────────────
export async function enviarCertificado(dados: { arquivoBase64: string; senha: string }, autor: Autor) {
  const emitente = await prisma.fiscalEmitente.findUnique({ where: { id: "unico" }, select: { cnpj: true } });
  if (!emitente) throw invalido("Cadastre o emitente antes de enviar o certificado.");
  const pfx = Buffer.from(dados.arquivoBase64, "base64");
  let lido;
  try {
    lido = lerCertificado(pfx, dados.senha);
  } catch (erro) {
    if (erro instanceof CertificadoInvalido) throw invalido(erro.message);
    throw erro;
  }
  const agora = new Date();
  if (lido.validoAte <= agora) throw invalido(`Este certificado venceu em ${lido.validoAte.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`);
  if (lido.validoDe > agora) throw invalido("Este certificado ainda não começou a valer.");
  if (!lido.cnpj) throw invalido("Não foi possível ler o CNPJ do certificado. Use um e-CNPJ A1.");
  if (raiz(lido.cnpj) !== raiz(emitente.cnpj)) throw invalido("O certificado é de outro CNPJ que não o do emitente.");

  const id = randomUUID();
  const [pfxCifrado, senhaCifrada] = comChave(() => [
    cifrar(pfx, { tabela: "FiscalCertificado", id, campo: "pfx" }),
    cifrar(dados.senha, { tabela: "FiscalCertificado", id, campo: "senha" }),
  ]);
  try {
    const salvo = await prisma.$transaction(async (tx) => {
      const anterior = await tx.fiscalCertificado.findFirst({ where: { ativo: true }, select: { id: true } });
      if (anterior) await tx.fiscalCertificado.update({ where: { id: anterior.id }, data: { ativo: false } });
      const novo = await tx.fiscalCertificado.create({
        data: {
          id, pfxCifrado, senhaCifrada, titular: lido.titular, cnpj: lido.cnpj!, validoDe: lido.validoDe, validoAte: lido.validoAte,
          impressaoDigital: lido.impressaoDigital, ativo: true, enviadoPorId: autor.userId,
        },
        select: SELECAO_CERTIFICADO,
      });
      return { novo, anteriorId: anterior?.id ?? null };
    });
    await registrar(autor, "FISCAL_CERTIFICADO_ENVIADO", "FiscalCertificado", id, {
      titular: lido.titular, cnpj: lido.cnpj, validoAte: lido.validoAte, impressaoDigital: lido.impressaoDigital, substituiu: salvo.anteriorId,
    });
    return certificadoVisivel(salvo.novo);
  } catch (erro) {
    if (violouUnico(erro)) {
      throw conflito(indiceViolado(erro, "impressaoDigital") ? "Este certificado já foi enviado antes." : "Outro certificado acabou de ser enviado. Recarregue e confira.");
    }
    throw erro;
  }
}

// ── CSC ─────────────────────────────────────────────────────────────────────
export async function salvarCsc(dados: { ambiente: FiscalAmbiente; idCsc: string; csc: string }, autor: Autor) {
  const emitente = await prisma.fiscalEmitente.findUnique({ where: { id: "unico" }, select: { id: true } });
  if (!emitente) throw invalido("Cadastre o emitente antes do CSC.");
  const producao = dados.ambiente === "PRODUCAO";
  const campo = producao ? "cscProducao" : "cscHomologacao";
  const cifrado = comChave(() => cifrar(dados.csc, { tabela: "FiscalEmitente", id: "unico", campo }));
  const salvo = await prisma.fiscalEmitente.update({
    where: { id: "unico" },
    data: producao
      ? { idCscProducao: dados.idCsc, cscProducaoCifrado: cifrado, atualizadoPorId: autor.userId }
      : { idCscHomologacao: dados.idCsc, cscHomologacaoCifrado: cifrado, atualizadoPorId: autor.userId },
  });
  await registrar(autor, "FISCAL_CSC_ALTERADO", "FiscalEmitente", "unico", { ambiente: dados.ambiente, idCsc: dados.idCsc });
  return emitenteVisivel(salvo);
}

// ── Cadastro fiscal do produto ──────────────────────────────────────────────
type CamposParciais = Partial<CamposFiscais>;

const SEM_FISCAL: CamposFiscais = { ncm: null, cest: null, cfop: null, origem: null, cstIcms: null, csosn: null, cClassTrib: null, cstIbsCbs: null };

export async function produtosFiscais(filtro: { situacao: "todos" | "incompletos" | "completos" }) {
  const [emitente, produtos] = await Promise.all([
    prisma.fiscalEmitente.findUnique({ where: { id: "unico" }, select: { crt: true } }),
    prisma.pdvProduto.findMany({
      orderBy: [{ ativo: "desc" }, { nome: "asc" }],
      select: { id: true, codigo: true, nome: true, ativo: true, categoriaId: true, fiscal: true },
    }),
  ]);
  const ncms = [...new Set(produtos.map((p) => p.fiscal?.ncm).filter((n): n is string => Boolean(n)))];
  const versao = ncms.length ? await prisma.fiscalTributoAproximado.findFirst({ orderBy: { importadoEm: "desc" }, select: { versao: true } }) : null;
  const comTabela = versao
    ? new Set((await prisma.fiscalTributoAproximado.findMany({ where: { versao: versao.versao, ncm: { in: ncms } }, select: { ncm: true } })).map((t) => t.ncm))
    : new Set<string>();
  // Grupo com o caminho ("Bebidas › Cervejas"): dois subgrupos de mesmo nome não se confundem.
  const nomeDoGrupo = await nomesDasCategorias(produtos.map((p) => p.categoriaId));
  const lista = produtos.map((p) => {
    const campos: CamposFiscais = p.fiscal
      ? { ncm: p.fiscal.ncm, cest: p.fiscal.cest, cfop: p.fiscal.cfop, origem: p.fiscal.origem, cstIcms: p.fiscal.cstIcms,
        csosn: p.fiscal.csosn, cClassTrib: p.fiscal.cClassTrib, cstIbsCbs: p.fiscal.cstIbsCbs }
      : SEM_FISCAL;
    const pendencias = pendenciasFiscais(campos, emitente?.crt ?? null);
    return {
      id: p.id, codigo: p.codigo, nome: p.nome, ativo: p.ativo, categoria: nomeDoGrupo(p.categoriaId), ...campos,
      conferidoEm: p.fiscal?.conferidoEm ?? null, completo: pendencias.length === 0, pendencias,
      semTributoAproximado: Boolean(campos.ncm) && !comTabela.has(campos.ncm!),
    };
  });
  if (filtro.situacao === "incompletos") return lista.filter((p) => !p.completo);
  if (filtro.situacao === "completos") return lista.filter((p) => p.completo);
  return lista;
}

/** Só os campos enviados mudam; os ausentes ficam como estão. */
const soEnviados = (campos: CamposParciais) =>
  Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== undefined)) as CamposParciais;

async function gravarFiscal(tx: Prisma.TransactionClient, pdvProdutoId: string, campos: CamposParciais, autor: Autor) {
  const atual = await tx.fiscalProduto.findUnique({ where: { pdvProdutoId } });
  const base = atual ? { ...SEM_FISCAL, ...atual } : SEM_FISCAL;
  const novo = { ...base, ...soEnviados(campos) };
  if (novo.cstIcms && novo.csosn) throw invalido("Informe CST do ICMS ou CSOSN, não os dois.");
  const dados = {
    ncm: novo.ncm, cest: novo.cest, cfop: novo.cfop, origem: novo.origem, cstIcms: novo.cstIcms, csosn: novo.csosn,
    cClassTrib: novo.cClassTrib, cstIbsCbs: novo.cstIbsCbs, conferidoPorId: autor.userId, conferidoEm: new Date(),
  };
  await tx.fiscalProduto.upsert({ where: { pdvProdutoId }, create: { pdvProdutoId, ...dados }, update: dados });
  return { antes: atual ? { ...SEM_FISCAL, ...pick(atual) } : null, depois: pick(novo) };
}

const pick = (c: CamposFiscais) => ({
  ncm: c.ncm, cest: c.cest, cfop: c.cfop, origem: c.origem, cstIcms: c.cstIcms, csosn: c.csosn, cClassTrib: c.cClassTrib, cstIbsCbs: c.cstIbsCbs,
});

export async function salvarFiscalDoProduto(pdvProdutoId: string, campos: CamposParciais, autor: Autor) {
  const produto = await prisma.pdvProduto.findUnique({ where: { id: pdvProdutoId }, select: { id: true } });
  if (!produto) throw naoEncontrado("Produto");
  let mudanca;
  try {
    mudanca = await prisma.$transaction((tx) => gravarFiscal(tx, pdvProdutoId, campos, autor));
  } catch (erro) {
    // Duas pessoas gravando o primeiro cadastro do mesmo produto ao mesmo tempo: a segunda bate no índice único.
    if (violouUnico(erro)) throw conflito("Outra pessoa acabou de salvar este produto. Recarregue e confira.");
    throw erro;
  }
  await registrar(autor, "FISCAL_PRODUTO_ALTERADO", "FiscalProduto", pdvProdutoId, mudanca);
  const [linha] = (await produtosFiscais({ situacao: "todos" })).filter((p) => p.id === pdvProdutoId);
  return linha;
}

/** Aplica os mesmos campos a vários produtos de uma vez (ex.: NCM e CFOP de todas as bebidas). */
export async function aplicarFiscalEmLote(dados: { produtoIds: string[]; campos: CamposParciais }, autor: Autor) {
  const enviados = soEnviados(dados.campos);
  if (Object.keys(enviados).length === 0) throw invalido("Preencha ao menos um campo para aplicar.");
  const existentes = await prisma.pdvProduto.count({ where: { id: { in: dados.produtoIds } } });
  if (existentes !== dados.produtoIds.length) throw naoEncontrado("Produto");
  await prisma.$transaction(async (tx) => {
    for (const id of dados.produtoIds) await gravarFiscal(tx, id, enviados, autor);
  }, { timeout: 30_000 });
  await registrar(autor, "FISCAL_PRODUTO_LOTE", "FiscalProduto", dados.produtoIds[0], { produtos: dados.produtoIds, campos: enviados });
  return { aplicados: dados.produtoIds.length };
}

// ── Tributos aproximados (IBPT) ─────────────────────────────────────────────
type LinhaTributo = { ncm: string; ex: string; federalNacional: string; federalImportado: string; estadual: string; municipal: string };

/** Recebe a tabela em pedaços (a tela lê o arquivo). Repetir um pedaço não duplica: (ncm, ex, versão) é único. */
export async function importarTributos(
  dados: { versao: string; fonte: string; vigenciaInicio: string; vigenciaFim: string; linhas: LinhaTributo[] },
  autor: Autor,
) {
  const outraFaixa = await prisma.fiscalTributoAproximado.findFirst({
    where: {
      versao: dados.versao,
      NOT: { vigenciaInicio: new Date(`${dados.vigenciaInicio}T00:00:00Z`), vigenciaFim: new Date(`${dados.vigenciaFim}T00:00:00Z`) },
    },
    select: { id: true },
  });
  if (outraFaixa) throw conflito("Esta versão da tabela já foi importada com outra vigência.");
  const { count } = await prisma.fiscalTributoAproximado.createMany({
    data: dados.linhas.map((l) => ({
      ncm: l.ncm, ex: l.ex, aliquotaFederalNacional: l.federalNacional, aliquotaFederalImportado: l.federalImportado,
      aliquotaEstadual: l.estadual, aliquotaMunicipal: l.municipal, versao: dados.versao, fonte: dados.fonte,
      vigenciaInicio: new Date(`${dados.vigenciaInicio}T00:00:00Z`), vigenciaFim: new Date(`${dados.vigenciaFim}T00:00:00Z`),
    })),
    skipDuplicates: true,
  });
  await registrar(autor, "FISCAL_TRIBUTOS_IMPORTADOS", "FiscalTributoAproximado", dados.versao, {
    versao: dados.versao, recebidas: dados.linhas.length, inseridas: count,
  });
  return { recebidas: dados.linhas.length, inseridas: count };
}

// ── Credenciadoras ──────────────────────────────────────────────────────────
type CredenciadoraEntrada = { nome: string; cnpj: string; padrao: boolean; ativo: boolean };
type MaquininhaEntrada = { nome: string; credenciadoraId: string; ativo: boolean };

export async function salvarCredenciadora(id: string | null, dados: CredenciadoraEntrada, autor: Autor) {
  if (dados.padrao && !dados.ativo) throw invalido("A credenciadora padrão precisa estar ativa.");
  try {
    const salvo = await prisma.$transaction(async (tx) => {
      if (id && !(await tx.pdvCredenciadora.findUnique({ where: { id }, select: { id: true } }))) throw naoEncontrado("Credenciadora");
      if (dados.padrao) await tx.pdvCredenciadora.updateMany({ where: { padrao: true, ...(id ? { NOT: { id } } : {}) }, data: { padrao: false } });
      return id ? tx.pdvCredenciadora.update({ where: { id }, data: dados }) : tx.pdvCredenciadora.create({ data: dados });
    });
    await registrar(autor, id ? "PDV_CREDENCIADORA_ALTERADA" : "PDV_CREDENCIADORA_CRIADA", "PdvCredenciadora", salvo.id, dados);
    return salvo;
  } catch (erro) {
    if (violouUnico(erro)) {
      throw conflito(indiceViolado(erro, "cnpj") ? "Já existe uma credenciadora com este CNPJ." : "Outra credenciadora acabou de virar a padrão. Recarregue e confira.");
    }
    throw erro;
  }
}

/** Cada aparelho de cartão da casa: é o que permite conferir o dia com o extrato de cada um. */
export async function salvarMaquininha(id: string | null, dados: MaquininhaEntrada, autor: Autor) {
  try {
    const salvo = await prisma.$transaction(async (tx) => {
      if (id && !(await tx.pdvMaquininha.findUnique({ where: { id }, select: { id: true } }))) throw naoEncontrado("Maquininha");
      const credenciadora = await tx.pdvCredenciadora.findUnique({ where: { id: dados.credenciadoraId }, select: { ativo: true } });
      if (!credenciadora) throw invalido("Credenciadora não encontrada.");
      // Fora do catálogo sem ninguém ver, o cartão dele iria parar no aparelho que sobrou.
      if (dados.ativo && !credenciadora.ativo) throw invalido("A credenciadora desta maquininha está desativada.");
      return id ? tx.pdvMaquininha.update({ where: { id }, data: dados }) : tx.pdvMaquininha.create({ data: dados });
    });
    await registrar(autor, id ? "PDV_MAQUININHA_ALTERADA" : "PDV_MAQUININHA_CRIADA", "PdvMaquininha", salvo.id, dados);
    return salvo;
  } catch (erro) {
    if (violouUnico(erro)) throw conflito("Já existe uma maquininha com este nome.");
    throw erro;
  }
}
