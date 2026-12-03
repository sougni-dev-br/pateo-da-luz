import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../../api/client", () => ({
  getEventsOnPeriod: vi.fn(async () => []),
  launchEvents: vi.fn(async () => ({ editions: [] })),
  matchEventSeries: vi.fn(async () => []),
}));

import { getEventsOnPeriod, launchEvents, matchEventSeries } from "../../../../api/client";
import { NovaEdicaoDialog } from "../NovaEdicaoDialog";
import { datasDe, novoRascunho, proximoTitulo, semOEvento } from "../lancamento";

// Eventos fictícios (repositório público).
const existente = (editionId: string, seriesName: string, coalitionId: string | null = null, dates = ["2026-12-01"]) =>
  ({ editionId, seriesId: `s-${editionId}`, seriesName, title: seriesName, coalitionId, dates });

function abrir(props: Partial<Parameters<typeof NovaEdicaoDialog>[0]> = {}) {
  const onCriada = vi.fn();
  render(<NovaEdicaoDialog aberto mesSugerido={{ ano: 2026, mes: 12 }} podeEditar onFechar={vi.fn()} onCriada={onCriada} {...props} />);
  return onCriada;
}
const cartao = (n: number) => within(screen.getByRole("group", { name: `Evento ${n}` }));
const nomear = (n: number, nome: string) => fireEvent.change(cartao(n).getByLabelText(/^Nome do evento/), { target: { value: nome } });
const enviado = () => vi.mocked(launchEvents).mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getEventsOnPeriod).mockResolvedValue([]);
  vi.mocked(matchEventSeries).mockResolvedValue([]);
});

describe("lançar eventos", () => {
  test("um evento sozinho no dia: sem pergunta de coligação", async () => {
    const onCriada = abrir();
    nomear(1, "Feira Alfa");
    fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
    await waitFor(() => expect(onCriada).toHaveBeenCalled());
    expect(screen.queryByText(/coligação/)).toBeNull();
    expect(enviado()).toMatchObject({ joinWith: [], events: [{ title: "Feira Alfa", startDate: "2026-12-01", endDate: "2026-12-01", junto: false }] });
  });

  test("dois de uma vez, nas mesmas datas, marcados como coligação", async () => {
    const onCriada = abrir({ dataSugerida: "2026-12-10" });
    nomear(1, "Feira Alfa");
    fireEvent.change(cartao(1).getByLabelText(/^Fim/), { target: { value: "2026-12-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar outro evento" }));
    nomear(2, "Mostra Beta");
    const periodo = within(screen.getByRole("group", { name: /feito junto/ }));
    fireEvent.click(periodo.getByRole("checkbox", { name: /Feira Alfa/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lançar 2 eventos" }));
    expect(screen.getByText(/marque pelo menos dois/)).toBeInTheDocument();
    fireEvent.click(periodo.getByRole("checkbox", { name: /Mostra Beta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lançar 2 eventos" }));
    await waitFor(() => expect(onCriada).toHaveBeenCalled());
    expect(enviado().events).toMatchObject([
      { title: "Feira Alfa", startDate: "2026-12-10", endDate: "2026-12-12", junto: true },
      { title: "Mostra Beta", startDate: "2026-12-10", endDate: "2026-12-12", junto: true },
    ]);
  });

  test("marcar um já lançado coliga o evento novo, levando o grupo inteiro", async () => {
    vi.mocked(getEventsOnPeriod).mockResolvedValue([existente("a", "Fórum Gama", "col"), existente("b", "Expo Delta", "col")]);
    const onCriada = abrir();
    nomear(1, "Feira Alfa");
    fireEvent.click(await screen.findByRole("checkbox", { name: /Fórum Gama \+ Expo Delta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
    await waitFor(() => expect(onCriada).toHaveBeenCalled());
    expect(enviado()).toMatchObject({ joinWith: ["a", "b"], events: [{ junto: true }] });
  });

  test("sem permissão de editar, mostra quem está no dia mas não deixa juntar", async () => {
    vi.mocked(getEventsOnPeriod).mockResolvedValue([existente("a", "Fórum Gama")]);
    abrir({ podeEditar: false });
    expect(await screen.findByText("Fórum Gama")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Fórum Gama/ })).toBeNull();
  });

  test("edição nova de evento conhecido: avisa se já está lançado e aproveita a última", async () => {
    vi.mocked(matchEventSeries).mockResolvedValue([{ id: "s-a", name: "Feira Alfa", origin: "CENTRO_CONVENCOES", exato: true, ultima: { title: "21ª Feira Alfa 2025", startDate: "2025-12-01", floor: "4º andar", contact: "Contato Modelo" } }]);
    vi.mocked(getEventsOnPeriod).mockResolvedValue([existente("a", "Feira Alfa")]);
    const onCriada = abrir();
    nomear(1, "Feira Alfa");
    fireEvent.click(await screen.findByRole("button", { name: "Aproveitar nome, andar e contato" }));
    expect(screen.getByRole("alert")).toHaveTextContent("já está lançado em 01/12");
    await waitFor(() => expect(cartao(1).getByLabelText(/^Nome do evento/)).toHaveValue("22ª Feira Alfa 2026"));
    fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
    await waitFor(() => expect(onCriada).toHaveBeenCalled());
    expect(enviado().events[0]).toMatchObject({ seriesId: "s-a", floor: "4º andar", contact: "Contato Modelo" });
  });

  test("tirar o primeiro evento mantém as datas de quem ficou", async () => {
    abrir({ dataSugerida: "2026-12-10" });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar outro evento" }));
    fireEvent.click(screen.getByRole("button", { name: "Tirar o evento 1" }));
    expect(cartao(1).getByLabelText(/^Início/)).toHaveValue("2026-12-10");
  });

  test("tirar o primeiro não muda as datas que os outros mostravam", () => {
    const lista = [
      { ...novoRascunho(0, "2026-12-10"), fim: "2026-12-12" },
      { ...novoRascunho(1, "2026-12-20"), mesmasDatas: false, fim: "2026-12-22" },
      novoRascunho(2, "2026-12-10"),
    ];
    const resto = semOEvento(lista, 0);
    expect(resto.map((r) => datasDe(r, resto[0]))).toEqual([{ inicio: "2026-12-20", fim: "2026-12-22" }, { inicio: "2026-12-10", fim: "2026-12-12" }]);
  });

  test("falha ao ver quem está nos dias avisa e não apaga a coligação marcada", async () => {
    vi.mocked(getEventsOnPeriod).mockResolvedValueOnce([existente("a", "Fórum Gama", null, ["2026-12-01", "2026-12-02"])]).mockRejectedValueOnce(new Error("rede"));
    const onCriada = abrir();
    nomear(1, "Feira Alfa");
    fireEvent.click(await screen.findByRole("checkbox", { name: /Fórum Gama/ }));
    fireEvent.change(cartao(1).getByLabelText(/^Fim/), { target: { value: "2026-12-02" } });
    expect(await screen.findByText(/Não deu para ver quem já está/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
    await waitFor(() => expect(onCriada).toHaveBeenCalled());
    expect(enviado().joinWith).toEqual(["a"]);
  });

  test("número e ano da próxima edição", () => {
    expect(proximoTitulo("9º Congresso Fictício", "2025-03-01", "2026-03-01")).toBe("10º Congresso Fictício");
    expect(proximoTitulo("Feira 2025", "2025-03-01", "2026-03-01")).toBe("Feira 2026");
  });
});
