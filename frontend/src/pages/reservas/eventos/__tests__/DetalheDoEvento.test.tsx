import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/reservationEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/reservationEvents")>()),
  getEvento: vi.fn(), getResponsaveis: vi.fn(), salvarEvento: vi.fn(), salvarItensDoEvento: vi.fn(), salvarProgramacao: vi.fn(),
  mudarEtapa: vi.fn(), getParcelas: vi.fn(),
}));
vi.mock("../../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/reservations")>()), buscarPratos: vi.fn(),
}));

import { ApiError } from "../../../../api/client";
import { getEvento, getParcelas, getResponsaveis, mudarEtapa, salvarEvento, salvarItensDoEvento, salvarProgramacao } from "../../../../api/reservationEvents";
import { buscarPratos } from "../../../../api/reservations";
import { VERSAO, evento, eventoSemValores, ficha, parcelas, reservaDoEvento } from "./fixtures";
import { abrirEvento, botao, esperarEvento, preencher, regiao, semBotao, soVer, tudo } from "./montarEvento";

const comFicha = (o: Parameters<typeof ficha>[0] = {}) => vi.mocked(getEvento).mockResolvedValue(ficha(o));
const clicar = (name: string | RegExp) => fireEvent.click(botao(name));
const semValores = () => {
  sessao.user.modulePermissions = { "reservation-events": tudo };
  comFicha({ canSeeValues: false, event: eventoSemValores() });
};

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { "reservation-events": tudo, "reservation-events-values": tudo, reservations: tudo };
  vi.mocked(getResponsaveis).mockResolvedValue({ items: [{ id: "u1", name: "Operador Um" }] });
  vi.mocked(getParcelas).mockResolvedValue(parcelas());
  comFicha();
  vi.mocked(salvarEvento).mockResolvedValue(ficha());
  vi.mocked(salvarItensDoEvento).mockResolvedValue(ficha());
  vi.mocked(salvarProgramacao).mockResolvedValue(ficha());
  vi.mocked(mudarEtapa).mockResolvedValue(ficha({ event: evento({ commercialStatus: "APROVADO", nextStatuses: ["CONTRATO_ASSINADO", "PERDIDO"] }) }));
});
afterEach(() => vi.restoreAllMocks());

describe("Evento: leitura", () => {
  test("sem permissão, explica e não consulta", () => {
    sessao.user.modulePermissions = {};
    abrirEvento();
    expect(screen.getByRole("alert")).toHaveTextContent("Você não tem permissão para ver eventos");
    expect(getEvento).not.toHaveBeenCalled();
  });

  test("mostra orçamento, totais, itens, programação e histórico", async () => {
    abrirEvento();
    await esperarEvento();
    expect(regiao("Orçamento")).toHaveTextContent("Pacote Exemplo");
    expect(regiao("Orçamento")).toHaveTextContent(/R\$\s*4\.300,00/);
    expect(within(regiao("Orçamento")).getByRole("link", { name: "Abrir documento" })).toHaveAttribute("rel", "noopener noreferrer");
    expect(regiao("Cardápio e extras")).toHaveTextContent("Prato Exemplo");
    expect(regiao("Cardápio e extras")).toHaveTextContent(/R\$\s*300,00/);
    expect(regiao("Programação")).toHaveTextContent("19:00");
    expect(regiao("Histórico")).toHaveTextContent("Operador Um");
    expect(screen.getByRole("link", { name: "Ver reserva" })).toHaveAttribute("href", "/reservas/r1");
  });

  test("link do documento que não é http não vira link", async () => {
    comFicha({ event: evento({ documentUrl: "javascript:alert(1)" }) });
    abrirEvento();
    await esperarEvento();
    expect(screen.queryByRole("link", { name: "Abrir documento" })).not.toBeInTheDocument();
  });

  test("sem valores: nada de preços, e as parcelas não são consultadas", async () => {
    semValores();
    abrirEvento();
    await esperarEvento();
    expect(regiao("Orçamento")).not.toHaveTextContent("R$");
    expect(regiao("Cardápio e extras")).not.toHaveTextContent("R$");
    expect(regiao("Sinal e parcelas")).toHaveTextContent("sem permissão para ver os valores");
    expect(getParcelas).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Ver reserva" })).not.toBeInTheDocument();
  });

  test("só ver: nenhum botão de alteração", async () => {
    sessao.user.modulePermissions = { "reservation-events": soVer };
    comFicha({ canSeeValues: false, event: eventoSemValores() });
    abrirEvento();
    await esperarEvento();
    for (const nome of [/^Editar/, /^Passar para/, "Dar como perdido"]) semBotao(nome);
  });

  test("evento perdido mostra o motivo e fica só para consulta", async () => {
    comFicha({ reservation: reservaDoEvento({ status: "CANCELADA" }), event: evento({ commercialStatus: "PERDIDO", lostReason: "PRECO", lostNotes: "achou caro", nextStatuses: [] }) });
    abrirEvento();
    await esperarEvento();
    expect(regiao("Etapa comercial")).toHaveTextContent("Preço");
    expect(regiao("Etapa comercial")).toHaveTextContent("achou caro");
    semBotao(/^Editar/);
  });

  test("cliente anonimizado: só consulta", async () => {
    comFicha({ reservation: reservaDoEvento({ customer: { id: "c1", name: "Cliente Teste", phone: null, isWhatsapp: false, anonymized: true } }) });
    abrirEvento();
    await esperarEvento();
    semBotao(/^Editar/);
    semBotao(/^Passar para/);
  });
});

describe("Evento: criar orçamento", () => {
  test("reserva sem orçamento: cria com versão nula", async () => {
    comFicha({ event: null });
    abrirEvento();
    await esperarEvento();
    expect(screen.getByText("Esta reserva ainda não tem orçamento.")).toBeInTheDocument();
    clicar("Criar orçamento");
    preencher("Nome do pacote", "Pacote Novo");
    preencher("Valor por pessoa (R$)", "9000");
    preencher("Mínimo garantido (pessoas)", "30");
    clicar("Salvar orçamento");
    await waitFor(() => expect(salvarEvento).toHaveBeenCalledTimes(1));
    expect(salvarEvento).toHaveBeenCalledWith("r1", expect.objectContaining({ updatedAt: null, packageName: "Pacote Novo", pricePerPerson: 90, discountAmount: 0, minGuests: 30, finalGuests: null }));
  });

  test("reserva cancelada não ganha orçamento", async () => {
    comFicha({ event: null, reservation: reservaDoEvento({ status: "CANCELADA" }) });
    abrirEvento();
    await esperarEvento();
    semBotao("Criar orçamento");
    expect(screen.getByText(/não está ativa/)).toBeInTheDocument();
  });
});

describe("Evento: editar", () => {
  test("quem não edita valores salva sem enviar preço", async () => {
    semValores();
    abrirEvento();
    await esperarEvento();
    clicar("Editar orçamento");
    expect(screen.queryByLabelText("Valor por pessoa (R$)")).not.toBeInTheDocument();
    preencher("Nome do pacote", "Pacote Novo");
    clicar("Salvar orçamento");
    await waitFor(() => expect(salvarEvento).toHaveBeenCalled());
    const enviado = vi.mocked(salvarEvento).mock.calls[0][1];
    expect(enviado).toMatchObject({ updatedAt: VERSAO, packageName: "Pacote Novo", minGuests: 30, finalGuests: null });
    expect(enviado).not.toHaveProperty("pricePerPerson");
    expect(enviado).not.toHaveProperty("discountAmount");
  });

  test("quem não edita valores vê mínimo e confirmados travados, com o motivo", async () => {
    semValores();
    abrirEvento();
    await esperarEvento();
    clicar("Editar orçamento");
    expect(screen.getByLabelText("Mínimo garantido (pessoas)")).toBeDisabled();
    expect(screen.getByLabelText("Convidados confirmados")).toBeDisabled();
    expect(screen.getByText(/mudam o total do evento/i)).toBeInTheDocument();
  });

  test("quem edita valores muda mínimo e confirmados", async () => {
    abrirEvento();
    await esperarEvento();
    clicar("Editar orçamento");
    expect(screen.getByLabelText("Mínimo garantido (pessoas)")).toBeEnabled();
    expect(screen.queryByText(/mudam o total do evento/i)).not.toBeInTheDocument();
    preencher("Convidados confirmados", "42");
    clicar("Salvar orçamento");
    await waitFor(() => expect(salvarEvento).toHaveBeenCalled());
    expect(vi.mocked(salvarEvento).mock.calls[0][1]).toMatchObject({ finalGuests: 42 });
  });

  test("link sem https é recusado antes de enviar", async () => {
    abrirEvento();
    await esperarEvento();
    clicar("Editar orçamento");
    preencher("Link do orçamento ou contrato", "exemplo.test/doc");
    clicar("Salvar orçamento");
    expect(screen.getByRole("alert")).toHaveTextContent("https://");
    expect(salvarEvento).not.toHaveBeenCalled();
  });

  test("conflito de versão oferece carregar a atual", async () => {
    vi.mocked(salvarEvento).mockRejectedValue(new ApiError("Este evento foi alterado por outra pessoa.", 409, { stale: true }));
    abrirEvento();
    await esperarEvento();
    clicar("Editar orçamento");
    preencher("Nome do pacote", "Outro nome");
    clicar("Salvar orçamento");
    fireEvent.click(await screen.findByRole("button", { name: "Carregar a versão atual" }));
    await waitFor(() => expect(getEvento).toHaveBeenCalledTimes(2));
  });

  test("uma edição por vez: as outras seções e a etapa travam", async () => {
    abrirEvento();
    await esperarEvento();
    clicar("Editar programação");
    expect(botao("Editar orçamento")).toBeDisabled();
    expect(botao("Editar cardápio e extras")).toBeDisabled();
    expect(botao("Passar para Aprovado")).toBeDisabled();
  });

  test("sair da edição com alteração pede confirmação", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    abrirEvento();
    await esperarEvento();
    clicar("Editar orçamento");
    preencher("Nome do pacote", "Outro nome");
    clicar("Cancelar edição");
    expect(confirmar).toHaveBeenCalled();
    expect(screen.getByLabelText("Nome do pacote")).toHaveValue("Outro nome");
  });

  test("cardápio e extras vão ao servidor com preço só nos extras", async () => {
    abrirEvento();
    await esperarEvento();
    clicar("Editar cardápio e extras");
    clicar("Item do cardápio");
    preencher("Descrição do item 2 do cardápio", "Sobremesa fictícia");
    clicar("Salvar cardápio e extras");
    await waitFor(() => expect(salvarItensDoEvento).toHaveBeenCalled());
    expect(salvarItensDoEvento).toHaveBeenCalledWith("r1", { updatedAt: VERSAO, items: [
      { kind: "CARDAPIO", dishId: "p1", description: "Prato Exemplo", quantity: 40, unitPrice: null },
      { kind: "CARDAPIO", dishId: null, description: "Sobremesa fictícia", quantity: 1, unitPrice: null },
      { kind: "EXTRA", dishId: null, description: "Decoração fictícia", quantity: 2, unitPrice: 150 },
    ] });
  });

  test("quem não edita valores troca só o cardápio", async () => {
    semValores();
    abrirEvento();
    await esperarEvento();
    clicar("Editar cardápio e extras");
    semBotao("Extra");
    expect(screen.getByText(/os extras ficam como estão/i)).toBeInTheDocument();
    preencher("Quantidade do item 1 do cardápio", "45");
    clicar("Salvar cardápio e extras");
    await waitFor(() => expect(salvarItensDoEvento).toHaveBeenCalled());
    expect(vi.mocked(salvarItensDoEvento).mock.calls[0][1].items).toEqual([{ kind: "CARDAPIO", dishId: "p1", description: "Prato Exemplo", quantity: 45, unitPrice: null }]);
  });

  test("programação: inclui momento e exige hora e descrição", async () => {
    abrirEvento();
    await esperarEvento();
    clicar("Editar programação");
    clicar("Adicionar momento");
    clicar("Salvar programação");
    expect(screen.getByRole("alert")).toHaveTextContent("Momento 2");
    preencher("Hora do momento 2", "20:30");
    preencher("O que acontece no momento 2", "Jantar servido");
    clicar("Salvar programação");
    await waitFor(() => expect(salvarProgramacao).toHaveBeenCalledWith("r1", { updatedAt: VERSAO, items: [{ time: "19:00", label: "Chegada" }, { time: "20:30", label: "Jantar servido" }] }));
  });
});

describe("Evento: etapa", () => {
  test("avançar pede confirmação, porque não há volta", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    abrirEvento();
    await esperarEvento();
    clicar("Passar para Aprovado");
    expect(mudarEtapa).not.toHaveBeenCalled();
    expect(confirmar.mock.calls[0][0]).toContain("não há como voltar");
    clicar("Passar para Aprovado");
    await waitFor(() => expect(mudarEtapa).toHaveBeenCalledWith("r1", { updatedAt: VERSAO, status: "APROVADO" }));
    expect(await screen.findByRole("button", { name: "Passar para Contrato assinado" })).toBeInTheDocument();
  });

  test("perda exige motivo e avisa que cancela a reserva", async () => {
    abrirEvento();
    await esperarEvento();
    clicar("Dar como perdido");
    expect(regiao("Etapa comercial")).toHaveTextContent("A reserva também será cancelada");
    expect(botao("Confirmar perda")).toBeDisabled();
    preencher("Motivo da perda", "CONCORRENTE");
    preencher("Detalhe (opcional)", "fechou em outro lugar");
    clicar("Confirmar perda");
    await waitFor(() => expect(mudarEtapa).toHaveBeenCalledWith("r1", { updatedAt: VERSAO, status: "PERDIDO", lostReason: "CONCORRENTE", notes: "fechou em outro lugar" }));
  });

  test("sem editar Reservas, não dá para perder um evento que cancelaria a reserva", async () => {
    semValores();
    abrirEvento();
    await esperarEvento();
    clicar("Dar como perdido");
    expect(regiao("Etapa comercial")).toHaveTextContent("é preciso poder editar Reservas");
    semBotao("Confirmar perda");
  });

  test("recusa do servidor fica à vista", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(mudarEtapa).mockRejectedValue(new ApiError("A reserva deste evento não está ativa: corrija a reserva antes.", 409));
    abrirEvento();
    await esperarEvento();
    clicar("Passar para Aprovado");
    expect(await screen.findByRole("alert")).toHaveTextContent("não está ativa");
  });
});

describe("Evento: nada digitado se perde", () => {
  const conflito = () => new ApiError("Este evento foi alterado por outra pessoa.", 409, { stale: true });

  test("o erro antigo de uma seção some quando outra é aberta, sem apagar o rascunho", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(mudarEtapa).mockRejectedValue(conflito());
    abrirEvento();
    await esperarEvento();
    clicar("Passar para Aprovado");
    await screen.findByRole("button", { name: "Carregar a versão atual" });
    clicar("Editar orçamento");
    semBotao("Carregar a versão atual");
    preencher("Nome do pacote", "Pacote digitado");
    expect(screen.getByLabelText("Nome do pacote")).toHaveValue("Pacote digitado");
  });

  test("enquanto o evento é relido, nenhuma edição abre", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(mudarEtapa).mockRejectedValue(conflito());
    abrirEvento();
    await esperarEvento();
    clicar("Passar para Aprovado");
    vi.mocked(getEvento).mockReturnValue(new Promise(() => {}));
    fireEvent.click(await screen.findByRole("button", { name: "Carregar a versão atual" }));
    await waitFor(() => expect(getEvento).toHaveBeenCalledTimes(2));
    for (const nome of ["Editar orçamento", "Editar cardápio e extras", "Editar programação", "Passar para Aprovado"]) expect(botao(nome)).toBeDisabled();
  });

  test("motivo de perda preenchido pede confirmação para descartar", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    abrirEvento();
    await esperarEvento();
    clicar("Dar como perdido");
    preencher("Motivo da perda", "DATA");
    clicar("Voltar");
    expect(confirmar).toHaveBeenCalled();
    expect(screen.getByLabelText("Motivo da perda")).toHaveValue("DATA");
  });

  test("sem permissão de valores, a busca de prato não mostra preço", async () => {
    semValores();
    sessao.user.modulePermissions = { "reservation-events": tudo, reservations: tudo };
    vi.mocked(buscarPratos).mockResolvedValue({ items: [{ id: "p9", name: "Prato Buscado", price: 55 }] } as never);
    abrirEvento();
    await esperarEvento();
    clicar("Editar cardápio e extras");
    preencher("Buscar prato", "pra");
    const achado = await screen.findByRole("button", { name: /Prato Buscado/ });
    expect(achado).not.toHaveTextContent("55");
  });
});
