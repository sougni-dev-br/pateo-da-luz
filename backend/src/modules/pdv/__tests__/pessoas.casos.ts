// Casos da fase A1, PR (d): o PDV decide com as próprias pessoas e papéis. Rodam DENTRO da suíte pdv.integracao.test.ts
// (mesmo banco de teste e mesma limpeza), para nenhum TRUNCATE de outro arquivo correr em paralelo com eles. A pessoa
// vinculada tem id DIFERENTE da conta do ERP: prova de que o código não supõe ids iguais (R-A1-4). Dados fictícios.
import { randomUUID } from "node:crypto";

import { beforeAll, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { validarSupervisor } from "../supervisao.service.js";

type Cliente = {
  get: (rota: string) => Test;
  post: (rota: string, corpo?: object) => Test;
  put: (rota: string, corpo: object) => Test;
};
// A sessão simulada é uma só: cada chamada entra de novo como quem age (por isso c() e g()).
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
export type Conta = { id: string; name: string; role: string };
type ComoConta = (conta: Conta, opcoes?: { deveTrocarSenha?: boolean }) => Cliente;

const NADA = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };

export function casosDePessoas(como: Como, comoConta: ComoConta, gerenteId: string, caixaId: string) {
  const marca = randomUUID().slice(0, 8);
  // Conta do ERP só com "ver" no PDV pelo perfil: o que ela faz no PDV vem do papel da pessoa, não do ERP (D-A1-4).
  const conta: Conta = { id: `a1d-conta-${marca}`, name: `Conta vinculada ${marca}`, role: "VISUALIZACAO" };
  const semPessoa: Conta = { id: `a1d-sem-pessoa-${marca}`, name: `Sem pessoa ${marca}`, role: "ADMIN" };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    for (const c of [conta, semPessoa]) {
      await prisma.user.create({ data: { id: c.id, name: c.name, email: `${c.id}@exemplo.test`, passwordHash: "x", role: c.role as never } });
    }
  });

  test("A1 (d): conta do ERP sem pessoa do PDV e troca obrigatória de senha são barradas", async () => {
    const sem = await comoConta(semPessoa).get("/pdv/estado").expect(403);
    expect(sem.body.code).toBe("CONTA_SEM_PESSOA");
    expect(sem.body.message).toMatch(/não está ligada a uma pessoa do PDV/);
    const trocar = await comoConta({ id: gerenteId, name: "Gerente", role: "ADMIN" }, { deveTrocarSenha: true }).get("/pdv/eu").expect(403);
    expect(trocar.body.code).toBe("MUST_CHANGE_PASSWORD");
  });

  test("A1 (d): GET /pdv/eu devolve só a própria pessoa e o que ela pode no PDV", async () => {
    const eu = (await como("caixa").get("/pdv/eu").expect(200)).body;
    expect(eu.pessoa.id).toBe(caixaId);
    expect(eu.permissoes.pdv.create).toBe(true);
    expect(eu.permissoes["pdv-supervisao"]).toEqual(NADA);
    expect(JSON.stringify(eu)).not.toMatch(/senha|hash/i);
  });

  test("A1 (d): vincular conta do ERP cria pessoa de id novo, que entra, age e não se autoaprova", async () => {
    const g = () => como("gerente");
    const papeis = (await g().get("/pdv/cadastros/papeis").expect(200)).body as Array<{ id: string; nome: string }>;
    ids.papel = papeis.find((p) => p.nome === "Gestão completa")!.id;
    const contas = (await g().get("/pdv/cadastros/pessoas/contas-do-erp").expect(200)).body as Array<{ id: string }>;
    expect(contas.map((c) => c.id)).toContain(conta.id);

    const clientId = randomUUID();
    const criada = (await g().post("/pdv/cadastros/pessoas", { clientId, nome: "", usuarioErpId: conta.id, papelId: ids.papel }).expect(201)).body;
    ids.pessoa = criada.id;
    expect(criada.id).not.toBe(conta.id);
    expect(criada.nome).toBe(conta.name);
    // Reenviar não cria outra; vincular de novo a mesma conta é recusado.
    expect((await g().post("/pdv/cadastros/pessoas", { clientId, nome: "", usuarioErpId: conta.id, papelId: ids.papel }).expect(201)).body.id).toBe(criada.id);
    await g().post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: "Outra", usuarioErpId: conta.id }).expect(409);

    const c = () => comoConta(conta);
    const eu = (await c().get("/pdv/eu").expect(200)).body;
    expect(eu.pessoa.id).toBe(ids.pessoa);
    expect(eu.contaDoErpId).toBe(conta.id);
    expect(eu.permissoes.pdv.create).toBe(true);

    // A ação grava a pessoa como autora e a conta do ERP só em usuarioSessaoId.
    await c().post("/pdv/senha", { senha: "730185" }).expect(200);
    expect(await prisma.pdvSenha.findUnique({ where: { pessoaId: ids.pessoa }, select: { ativo: true } })).toEqual({ ativo: true });
    const evento = await prisma.pdvEvento.findFirst({ where: { tipo: "SENHA_DEFINIDA", operadorId: ids.pessoa }, orderBy: { em: "desc" } });
    expect(evento).toMatchObject({ operadorId: ids.pessoa, usuarioSessaoId: conta.id, forma: "LOGIN" });
    // No AuditLog do ERP, userId é a conta (nunca o id da pessoa) e a pessoa vai em newValue.
    const noErp = await prisma.auditLog.findFirst({ where: { action: "PDV_SENHA_DEFINIDA", entityId: ids.pessoa }, orderBy: { createdAt: "desc" } });
    expect(noErp?.userId).toBe(conta.id);
    expect(noErp?.newValue).toMatchObject({ pessoaDoPdv: ids.pessoa });

    // Quem fez a ação (a pessoa, não a conta) não autoriza: recusado antes de conferir a senha.
    const autor = { userId: ids.pessoa, ipAddress: null, userAgent: "teste", forma: "LOGIN" as const, contaLogadaId: conta.id, pessoaDaContaLogadaId: ids.pessoa };
    await expect(validarSupervisor({ supervisorId: ids.pessoa, pin: "730185" }, autor)).rejects.toThrow(/outra pessoa/);
  });

  test("A1 (d): desligar no ERP tira do PDV e religar devolve; desligar no PDV vale com o ERP ativo", async () => {
    const c = () => comoConta(conta);
    await prisma.user.update({ where: { id: conta.id }, data: { isActive: false } });
    expect((await c().get("/pdv/eu").expect(403)).body.code).toBe("PESSOA_DESLIGADA");
    await prisma.user.update({ where: { id: conta.id }, data: { isActive: true } });
    await c().get("/pdv/eu").expect(200);

    const g = () => como("gerente");
    await g().post(`/pdv/cadastros/pessoas/${ids.pessoa}/desligar`, { clientId: randomUUID(), motivo: "Saiu da equipe" }).expect(200);
    expect((await c().get("/pdv/eu").expect(403)).body.code).toBe("PESSOA_DESLIGADA");
    const listada = ((await g().get("/pdv/cadastros/pessoas").expect(200)).body as Array<{ id: string; ativo: boolean; ativoEfetivo: boolean; motivoDesativacao: string }>)
      .find((p) => p.id === ids.pessoa);
    expect(listada).toMatchObject({ ativo: false, ativoEfetivo: false, motivoDesativacao: "Saiu da equipe" });
    await g().post(`/pdv/cadastros/pessoas/${ids.pessoa}/religar`, { clientId: randomUUID(), motivo: "Voltou" }).expect(200);
    await c().get("/pdv/eu").expect(200);

    // Ninguém mexe em si mesmo.
    await g().post(`/pdv/cadastros/pessoas/${gerenteId}/desligar`, { clientId: randomUUID(), motivo: "Teste" }).expect(403);
    await g().put(`/pdv/cadastros/pessoas/${gerenteId}`, { clientId: randomUUID(), papelId: null }).expect(403);
  });

  test("A1 (d): a permissão do ERP não muda mais o PDV; o ajuste no PDV muda (e o zerado bloqueia)", async () => {
    const c = () => comoConta(conta);
    await prisma.userMenuPermission.create({
      data: { userId: conta.id, menuId: "pdv", accessLevel: "NONE", canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false },
    });
    expect((await c().get("/pdv/eu").expect(200)).body.permissoes.pdv.create).toBe(true);
    await c().get("/pdv/estado").expect(200);

    const g = () => como("gerente");
    const zerar = { clientId: randomUUID(), ajustes: { pdv: NADA } };
    await g().put(`/pdv/cadastros/pessoas/${ids.pessoa}`, zerar).expect(200);
    // Reenviar a mesma alteração (resposta perdida) não dá erro nem grava de novo.
    await g().put(`/pdv/cadastros/pessoas/${ids.pessoa}`, zerar).expect(200);
    expect(await prisma.pdvEvento.count({ where: { tipo: "PAPEL_ALTERADO", chave: { contains: zerar.clientId } } })).toBe(1);
    expect((await c().get("/pdv/eu").expect(200)).body.permissoes.pdv).toEqual(NADA);
    await c().get("/pdv/estado").expect(403);
    const comAjuste = ((await g().get("/pdv/cadastros/pessoas").expect(200)).body as Array<{ id: string; ajustes: Record<string, unknown> }>).find((p) => p.id === ids.pessoa);
    expect(comAjuste?.ajustes.pdv).toEqual(NADA);

    await g().put(`/pdv/cadastros/pessoas/${ids.pessoa}`, { clientId: randomUUID(), ajustes: { pdv: null } }).expect(200);
    await c().get("/pdv/estado").expect(200);
  });

  test("A1 (d): gestão de pessoas só para quem administra os cadastros, sem hash na resposta", async () => {
    await como("leitor").get("/pdv/cadastros/pessoas").expect(403);
    await como("leitor").post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: "Pessoa nova" }).expect(403);
    const g = () => como("gerente");
    const lista = await g().get("/pdv/cadastros/pessoas").expect(200);
    expect(JSON.stringify(lista.body)).not.toMatch(/senhaHash|\$2[aby]\$/);
    // Pessoa só do PDV: sem conta do ERP.
    const so = (await g().post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: `Só do PDV ${marca}`, papelId: ids.papel }).expect(201)).body;
    expect(await prisma.pdvPessoa.findUnique({ where: { id: so.id }, select: { usuarioErpId: true, origem: true } })).toEqual({ usuarioErpId: null, origem: "PDV" });
    await g().post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: "   " }).expect(422);
  });

  test("A1 (d): gestor sem papel Administrador não mexe em quem pode mais nem dá o que não tem", async () => {
    const g = () => como("gerente");
    const papeis = (await g().get("/pdv/cadastros/papeis").expect(200)).body as Array<{ id: string; tudo: boolean }>;
    const administrador = papeis.find((p) => p.tudo)!.id;
    // O caixa tem "Gestão completa": administra os cadastros, mas não tem tudo.
    const k = () => como("caixa");
    await k().get("/pdv/cadastros/pessoas").expect(200);
    await k().post(`/pdv/cadastros/pessoas/${gerenteId}/desligar`, { clientId: randomUUID(), motivo: "Teste" }).expect(403);
    await k().put(`/pdv/cadastros/pessoas/${gerenteId}`, { clientId: randomUUID(), papelId: null }).expect(403);
    await k().put(`/pdv/cadastros/pessoas/${ids.pessoa}`, { clientId: randomUUID(), papelId: administrador }).expect(403);
    await k().post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: `Escalada ${marca}`, papelId: administrador }).expect(403);
    expect(await prisma.pdvPessoa.findUnique({ where: { id: gerenteId }, select: { ativo: true } })).toEqual({ ativo: true });
    // A pessoa vinculada tem supervisão e o caixa não (ajuste zerado): ela também está fora do alcance dele.
    await k().post(`/pdv/cadastros/pessoas/${ids.pessoa}/desligar`, { clientId: randomUUID(), motivo: "Teste" }).expect(403);
    // Dentro do alcance, pode: cadastrar pessoa sem papel.
    await k().post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: `Sem papel ${marca}` }).expect(201);
  });
}
