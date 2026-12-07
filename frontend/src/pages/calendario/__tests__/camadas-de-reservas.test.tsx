import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, test, vi } from "vitest";

import type { CalendarItem, CalendarSource, CalendarView } from "../../../api/client";
import { Camadas } from "../Camadas";
import { Ausencias, Ficha } from "../ConteudoDoDia";
import { alertasEmAberto, buscar } from "../visoes";

// Itens das Reservas e dos Prazos no dia. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({}));

const item = (o: Partial<CalendarItem> = {}): CalendarItem => ({
  id: "reservas:r1", origem: "reservas", tipo: "reserva", titulo: "Cliente Exemplo · Mesa · 4 pessoas", inicio: "2026-12-10T20:00", fim: "2026-12-10",
  diaInteiro: false, turno: "JANTAR", ambiente: null, pessoas: 4, status: "CONFIRMADA", cor: "#2F5F98", prioridade: "NORMAL",
  linkOrigem: "/reservas/r1", sensivel: true, ...o,
});
const abrir = (i: CalendarItem) => render(<MemoryRouter><ul><Ficha item={i} data={i.inicio.slice(0, 10)} aoAbrirAnotacao={() => {}} /></ul></MemoryRouter>);

describe("situação no cartão do dia", () => {
  test.each([
    ["PRE_RESERVA", "Pré-reserva"], ["CONFIRMADA", "Confirmada"], ["CHEGOU", "Chegou"], ["CONCLUIDA", "Concluída"],
    ["ORCAMENTO", "Orçamento"], ["ORCAMENTO_ENVIADO", "Orçamento enviado"], ["APROVADO", "Aprovado"],
    ["CONTRATO_ASSINADO", "Contrato assinado"], ["REALIZADO", "Realizado"],
  ])("%s aparece como %s", (status, rotulo) => {
    abrir(item({ status }));
    expect(screen.getByText(new RegExp(`Reservas · ${rotulo}$`))).toBeInTheDocument();
  });

  test("prazo vencido diz Atrasado e abre na reserva", () => {
    abrir(item({ id: "prazos:convidados:e1", origem: "prazos", tipo: "prazo", titulo: "Confirmar convidados · Cliente Exemplo", inicio: "2026-12-01", fim: "2026-12-01", diaInteiro: true, turno: "DIA_TODO", status: "ATRASADO" }));
    expect(screen.getByText("Prazos · Atrasado")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Abrir nas Reservas/ })).toHaveAttribute("href", "/reservas/r1");
  });

  test("sem acesso a Reservas o prazo não tem link", () => {
    abrir(item({ origem: "prazos", tipo: "prazo", status: null, linkOrigem: null }));
    expect(screen.queryByRole("link")).toBeNull();
  });

  test("situação de outras camadas não vira texto", () => {
    abrir(item({ origem: "eventos", tipo: "evento_externo", status: "CONFIRMADA" }));
    expect(screen.queryByText(/Confirmada/)).toBeNull();
  });
});

const visao = (o: Partial<CalendarView>): CalendarView => ({ inicio: "2026-12-01", fim: "2026-12-31", hoje: "2026-12-08", fontes: [], itens: [], previsao: [], alertas: [], ...o });

describe("ambiente pelo nome", () => {
  const comAmbiente = item({ ambiente: "cmx1area", ambienteNome: "Varanda" });

  test("aparece no cartão do dia", () => {
    abrir(comAmbiente);
    expect(screen.getByText(/Reservas · Varanda · Confirmada$/)).toBeInTheDocument();
  });

  test("a busca acha pelo nome e ignora o código interno", () => {
    const v = visao({ itens: [comAmbiente] });
    expect(buscar(v, ["2026-12-10"], [], "varanda")).toHaveLength(1);
    expect(buscar(v, ["2026-12-10"], [], "cmx1")).toEqual([]);
  });
});

test("prazo vencido continua em Atenção; outros alertas passados não", () => {
  const alerta = (tipo: string) => ({ data: "2026-12-01", tipo, gravidade: "atencao" as const, mensagem: tipo, itens: [] });
  expect(alertasEmAberto(visao({ alertas: [alerta("prazo_vencido"), alerta("dia_fechado")] })).map((a) => a.tipo)).toEqual(["prazo_vencido"]);
});

describe("ressalva de uma camada carregada", () => {
  const motivo = "Parcelas não exibidas: sem permissão para ver os valores de eventos.";
  const fontes: CalendarSource[] = [{ camada: "prazos", estado: "ok", motivo }];

  test("aparece junto das camadas", () => {
    render(<Camadas fontes={fontes} escondidas={[]} aoAlternar={() => {}} aoRecarregar={() => {}} />);
    expect(screen.getByText(motivo)).toBeInTheDocument();
  });

  test("é repetida no dia aberto", () => {
    render(<Ausencias fontes={fontes} />);
    expect(screen.getByText(motivo)).toBeInTheDocument();
  });
});
