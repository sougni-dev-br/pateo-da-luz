// Operação configurável (docs/PDV_OPERACAO_CONFIGURAVEL_PLANO.md): quem fecha e confere, e a sangria.
// Roda DENTRO de pdv.integracao.test.ts, no fim, sem turno aberto.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { dadosDoTurno } from "../resumo.texto.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

export function casosDaOperacaoConfiguravel(como: Como, gerenteId: string, atendenteId: string, pin: string) {
  describe("operação configurável por loja", () => {
    const gerente = () => como("gerente");
    const atendente = () => como("estoque");
    const config = (extra: object = {}) => gerente().put("/pdv/cadastros/configuracao", {
      taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false, modoCaixa: "FIXO", quemAbreOTurno: "ATENDENTE", ...extra,
    });
    const movimento = (turnoId: string, quem: Cliente, tipo: "SANGRIA" | "SUPRIMENTO", valor: string, autorizacao?: object) =>
      quem.post(`/pdv/turno/${turnoId}/movimentos`, { clientId: randomUUID(), tipo, valor, motivo: "teste de regra", autorizacao });
    const doGerente = { supervisorId: gerenteId, pin };
    let turnoId = "";

    let recuo = 500;
    const fecharTudo = async () => {
      for (const t of await prisma.turnoCaixa.findMany({ where: { OR: [{ status: { not: "FECHADO" } }, { dataOperacional: { gt: new Date(Date.now() - 50 * 86_400_000) } }] }, select: { id: true } })) {
        recuo += 1;
        await prisma.turnoCaixa.update({ where: { id: t.id }, data: { status: "FECHADO", dataOperacional: new Date(Date.UTC(2020, 0, 1) + recuo * 86_400_000) } });
      }
    };

    beforeAll(async () => {
      await fecharTudo();
      await prisma.pdvPessoaPermissao.upsert({
        where: { pessoaId_chave: { pessoaId: atendenteId, chave: "pdv-turno" } },
        update: { ver: true, criar: true }, create: { pessoaId: atendenteId, chave: "pdv-turno", ver: true, criar: true },
      });
      await config().expect(200);
      turnoId = (await atendente().post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(201)).body.id;
    });

    afterAll(async () => {
      await config({ quemAbreOTurno: "GESTOR", quemFechaOCaixa: "ABRIU_FECHA", sangriaAtiva: true, senhaNaSangria: "NUNCA", sangriaSemSenhaAte: "0.00" });
      await prisma.pdvPessoaPermissao.deleteMany({ where: { pessoaId: atendenteId, chave: "pdv-turno" } });
      await fecharTudo();
    });

    test("o padrão da loja repete o comportamento de antes", async () => {
      expect((await gerente().get("/pdv/cadastros").expect(200)).body.configuracao).toMatchObject({
        quemFechaOCaixa: "ABRIU_FECHA", sangriaAtiva: true, senhaNaSangria: "NUNCA", sangriaSemSenhaAte: "0.00",
      });
    });

    test("sangria desligada recusa só a sangria", async () => {
      await config({ sangriaAtiva: false }).expect(200);
      const recusada = await movimento(turnoId, atendente(), "SANGRIA", "10.00").expect(403);
      expect(recusada.body.message).toMatch(/desligada/);
      await movimento(turnoId, atendente(), "SUPRIMENTO", "10.00").expect(201);
    });

    test("sangria com senha sempre: exige outra pessoa e grava quem autorizou", async () => {
      await config({ sangriaAtiva: true, senhaNaSangria: "SEMPRE" }).expect(200);
      await movimento(turnoId, atendente(), "SANGRIA", "10.00").expect(403);
      await movimento(turnoId, gerente(), "SANGRIA", "10.00", doGerente).expect(403);
      await movimento(turnoId, atendente(), "SANGRIA", "10.00", doGerente).expect(201);
      const ajuste = await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { turnoId, tipo: "SANGRIA" }, orderBy: { em: "desc" } });
      expect([ajuste.operadorId, ajuste.supervisorId]).toEqual([atendenteId, gerenteId]);
    });

    test("sangria acima do valor: até o limite passa sem senha", async () => {
      await config({ senhaNaSangria: "ACIMA_DO_VALOR", sangriaSemSenhaAte: "50.00" }).expect(200);
      await movimento(turnoId, atendente(), "SANGRIA", "50.00").expect(201);
      await movimento(turnoId, atendente(), "SANGRIA", "50.01").expect(403);
    });

    test("sangria e suprimento não se alteram nem se apagam no banco", async () => {
      const gravado = await prisma.turnoCaixaMovimento.findFirstOrThrow({ where: { turnoId } });
      await expect(prisma.turnoCaixaMovimento.update({ where: { id: gravado.id }, data: { valor: 1 } })).rejects.toThrow();
      await expect(prisma.turnoCaixaMovimento.delete({ where: { id: gravado.id } })).rejects.toThrow();
    });

    test("separado: quem abriu não encerra as vendas", async () => {
      await config({ quemFechaOCaixa: "SEPARADO" }).expect(200);
      await atendente().post(`/pdv/turno/${turnoId}/encerrar`, {}).expect(403);
    });

    test("quem abriu fecha: encerra e entrega, mas não confere", async () => {
      await config({ quemFechaOCaixa: "ABRIU_FECHA" }).expect(200);
      await atendente().post(`/pdv/turno/${turnoId}/encerrar`, {}).expect(200);
      const caixa = (await atendente().get(`/pdv/turno/${turnoId}/caixas`).expect(200)).body.caixas[0];
      await atendente().post(`/pdv/turno/caixas/${caixa.id}/entregar`, { contagens: [{ forma: "DINHEIRO", contado: "0.00" }] }).expect(200);
      const depois = (await atendente().get(`/pdv/turno/${turnoId}/caixas`).expect(200)).body.caixas[0];
      expect(depois).toMatchObject({ status: "ENTREGUE", confiroOProprio: false, conferencia: null });
      await atendente().post(`/pdv/turno/caixas/${caixa.id}/conferir`, { justificativa: "tentativa" }).expect(403);
    });

    test("quem abriu fecha e confere: o próprio caixa, com justificativa, marcado no resumo", async () => {
      await config({ quemFechaOCaixa: "ABRIU_FECHA_E_CONFERE" }).expect(200);
      const caixa = (await atendente().get(`/pdv/turno/${turnoId}/caixas`).expect(200)).body.caixas[0];
      expect(caixa.confiroOProprio).toBe(true);
      expect(caixa.conferencia.contagens).toHaveLength(1);
      // Quem não abriu este caixa e não confere continua recusado.
      await como("leitor").post(`/pdv/turno/caixas/${caixa.id}/conferir`, {}).expect(403);
      await atendente().post(`/pdv/turno/caixas/${caixa.id}/conferir`, {}).expect(422);
      // Sem a marca da regra, o banco recusa a mesma pessoa nas duas pontas.
      await expect(prisma.pdvCaixa.update({ where: { id: caixa.id }, data: { status: "CONFERIDO", conferidoEm: new Date(), conferidoPorId: atendenteId } })).rejects.toThrow();
      const conferido = await atendente().post(`/pdv/turno/caixas/${caixa.id}/conferir`, { justificativa: "contagem de teste" }).expect(200);
      expect(conferido.body).toMatchObject({ status: "CONFERIDO", conferenciaPropria: true });
      const evento = await prisma.pdvEvento.findFirstOrThrow({ where: { caixaId: caixa.id, tipo: "CAIXA_CONFERIDO" } });
      expect(evento.depois).toMatchObject({ quemFechaOCaixa: "ABRIU_FECHA_E_CONFERE", porQuemEntregou: true });
      expect((await dadosDoTurno(turnoId)).alertas.join(" ")).toContain("conferido pelo próprio responsável");
    });

    test("a troca de regra fica na trilha com o antes e o depois", async () => {
      const linha = await prisma.pdvAuditoria.findFirstOrThrow({ where: { acao: "PDV_CONFIGURACAO_ALTERADA" }, orderBy: { em: "desc" } });
      expect(linha.antes).toHaveProperty("quemFechaOCaixa");
      expect(linha.depois).toMatchObject({ quemFechaOCaixa: "ABRIU_FECHA_E_CONFERE" });
    });
  });
}
