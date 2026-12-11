// Resumo e fechamento do turno. Roda DENTRO de pdv.integracao.test.ts, com o turno aberto.
import { randomUUID } from "node:crypto";

import { describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { dadosDoTurno } from "../resumo.texto.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

export function casosDoFechamento(como: Como, ids: Record<string, string>) {
  describe("resumo e fechamento do turno", () => {
    const c = () => como("caixa");
    const g = () => como("gerente");

    test("juntar duas contas não conta como conta cancelada", async () => {
      const sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const abrir = async () => (await c().post("/pdv/comandas", { clientId: randomUUID(), pessoas: 1, sessaoId: sessao }).expect(201)).body;
      const [a, b] = [await abrir(), await abrir()];
      const turnoId = a.turno.id as string;
      const antes = (await dadosDoTurno(turnoId)).contasCanceladas;
      await g().post(`/pdv/comandas/${a.comanda.id}/juntar`, { clientId: randomUUID(), origemId: b.comanda.id, motivo: "mesmo cliente" }).expect(200);
      expect((await dadosDoTurno(turnoId)).contasCanceladas).toBe(antes);
    });

    test("o caixa entregue traz o que entrou em vendas, por forma, e o turno diz qual é", async () => {
      const caixa = await prisma.pdvCaixa.findFirstOrThrow({
        where: { status: "CONFERIDO", turno: { status: "FECHADO" }, pagamentos: { some: { status: "APROVADO" } } }, orderBy: { turno: { fechadoEm: "desc" } }, include: { turno: true },
      });
      const pagos = await prisma.pdvPagamento.groupBy({ by: ["forma"], where: { caixaId: caixa.id, status: "APROVADO" }, _sum: { valor: true, trocoValor: true } });
      const lista = (await g().get(`/pdv/turno/${caixa.turnoId}/caixas`).expect(200)).body;
      expect(lista.turno).toMatchObject({ numero: caixa.turno.numero, dataOperacional: caixa.turno.dataOperacional.toISOString().slice(0, 10) });
      // Turno antigo, sem hora de fechamento, fica de fora: no Postgres o vazio viria na frente dos recentes.
      const listados = async () => (await g().get("/pdv/estado").expect(200)).body.turnosFechados.map((x: { id: string }) => x.id);
      expect(await listados()).toContain(caixa.turnoId);
      await prisma.turnoCaixa.update({ where: { id: caixa.turnoId }, data: { fechadoEm: null } });
      const semHora = await listados();
      await prisma.turnoCaixa.update({ where: { id: caixa.turnoId }, data: { fechadoEm: caixa.turno.fechadoEm } });
      expect(semHora).not.toContain(caixa.turnoId);
      const visto = lista.caixas.find((x: { id: string }) => x.id === caixa.id);
      expect(visto.conferencia.recebido).toEqual(Object.fromEntries(pagos.map((p) => [
        p.forma, p._sum.valor!.minus(p.forma === "DINHEIRO" ? p._sum.trocoValor ?? 0 : 0).toFixed(2),
      ])));
    });
  });
}
