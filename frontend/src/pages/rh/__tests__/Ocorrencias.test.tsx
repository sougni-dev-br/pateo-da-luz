import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  getCicloOcorrencias: vi.fn(),
  criarOcorrencia: vi.fn(async () => ({ id: "n1" })),
  corrigirOcorrencia: vi.fn(async () => ({ id: "o1" })),
  cancelarOcorrencia: vi.fn(async () => ({ id: "o1" })),
  criarTipoOcorrencia: vi.fn(async () => ({ id: "t9" })),
  criarCobrancaOcorrencia: vi.fn(async () => ({ ids: ["c1", "c2", "c3"] })),
  salvarTipoOcorrencia: vi.fn(async () => ({ id: "t1" })),
}));

import { type CicloOcorrencias, type Ocorrencia, type TipCobranca, cancelarOcorrencia, criarCobrancaOcorrencia, corrigirOcorrencia, criarOcorrencia, criarTipoOcorrencia, getCicloOcorrencias } from "../../../api/client";
import { HideValuesProvider } from "../../../design-system";
import { Ocorrencias } from "../Ocorrencias";

const tudo = { view: true, create: true, edit: true, delete: true, approve: false, admin: false };
const ocorrencia = (o: Partial<Ocorrencia> = {}): Ocorrencia => ({
  id: "o1", employeeId: "a", tipoId: "t1", tipoNome: "Atraso", pontosDoTipo: 2, data: "2026-11-27", pontos: 2,
  descricao: "Chegou 20 min atrasado", motivoPontos: null, lancadoPor: "Gerente", lancadoEm: "2026-11-27T12:00:00Z",
  alteradoPor: null, alteradoEm: null, canceladoEm: null, canceladoPor: null, motivoCancelamento: null, ...o,
});
const ciclo = (o: Partial<CicloOcorrencias> = {}): CicloOcorrencias => ({
  hoje: "2026-11-30",
  competencia: { ano: 2026, mes: 12 },
  ciclo: { inicio: "2026-11-26", fim: "2026-12-25", situacao: "ABERTO" },
  tipos: [{ id: "t1", nome: "Atraso", pontos: 2, ativo: true }, { id: "t2", nome: "Uniforme incompleto", pontos: 1, ativo: true }],
  funcionarios: [
    { id: "a", nome: "Ana Teste", apelido: null, ativo: true, saidaEm: null, participaGorjeta: true },
    { id: "b", nome: "Bruno Teste", apelido: null, ativo: true, saidaEm: null, participaGorjeta: false },
  ],
  ocorrencias: [ocorrencia()],
  resumo: [{ employeeId: "a", quantidade: 1, pontos: 2 }],
  ...o,
});
const abrir = () => render(<HideValuesProvider><MemoryRouter initialEntries={["/rh/ocorrencias?ciclo=2026-12"]}><Ocorrencias /></MemoryRouter></HideValuesProvider>);
const preencher = (rotulo: string | RegExp, valor: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { "employee-occurrences": tudo, "payroll-tips": tudo };
  vi.mocked(getCicloOcorrencias).mockResolvedValue(ciclo());
});

describe("Ocorrências", () => {
  test("mostra o ciclo, o placar e a lista", async () => {
    abrir();
    expect(await screen.findByText("Gorjeta de dezembro de 2026")).toBeInTheDocument();
    expect(getCicloOcorrencias).toHaveBeenCalledWith(2026, 12);
    expect(screen.getByText("26/11/2026 a 25/12/2026")).toBeInTheDocument();
    const placar = screen.getByRole("complementary", { name: /Descontos no ciclo/ });
    expect(within(placar).getByRole("button", { name: /Ana Teste/ })).toHaveTextContent("−2 pts");
    expect(screen.getByText("Chegou 20 min atrasado")).toBeInTheDocument();
  });

  test("registra com os pontos do tipo", async () => {
    abrir();
    await screen.findByText("Gorjeta de dezembro de 2026");
    preencher("Funcionário", "a");
    preencher("Tipo", "t2");
    preencher("O que aconteceu", "Sem avental no salão");
    fireEvent.click(screen.getByRole("button", { name: "Registrar ocorrência" }));
    await waitFor(() => expect(criarOcorrencia).toHaveBeenCalledWith({
      employeeId: "a", tipoId: "t2", data: "2026-11-30", descricao: "Sem avental no salão", pontos: 1, motivoPontos: null,
    }));
  });

  test("pontos diferentes do tipo exigem motivo", async () => {
    abrir();
    await screen.findByText("Gorjeta de dezembro de 2026");
    preencher("Funcionário", "a");
    preencher("Tipo", "t1");
    preencher(/^Pontos\s*Padrão do tipo/, "4");
    preencher("O que aconteceu", "Atrasou de novo");
    fireEvent.click(screen.getByRole("button", { name: "Registrar ocorrência" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Explique por que usar 4 pts");
    expect(criarOcorrencia).not.toHaveBeenCalled();
    preencher("Por que pontos diferentes do padrão?", "Segunda vez na semana");
    fireEvent.click(screen.getByRole("button", { name: "Registrar ocorrência" }));
    await waitFor(() => expect(criarOcorrencia).toHaveBeenCalledWith(expect.objectContaining({ pontos: 4, motivoPontos: "Segunda vez na semana" })));
  });

  test("aceita pontos fracionados na ocorrência", async () => {
    abrir();
    await screen.findByText("Gorjeta de dezembro de 2026");
    preencher("Funcionário", "a");
    preencher("Tipo", "t2");
    preencher(/^Pontos\s*Padrão do tipo/, "0,25");
    preencher("Por que pontos diferentes do padrão?", "Só um minuto de atraso");
    preencher("O que aconteceu", "Chegou 1 min atrasado");
    fireEvent.click(screen.getByRole("button", { name: "Registrar ocorrência" }));
    await waitFor(() => expect(criarOcorrencia).toHaveBeenCalledWith(expect.objectContaining({ pontos: 0.25, motivoPontos: "Só um minuto de atraso" })));
  });

  test("pontos com mais de 2 casas não são enviados", async () => {
    abrir();
    await screen.findByText("Gorjeta de dezembro de 2026");
    preencher("Funcionário", "a");
    preencher("Tipo", "t2");
    preencher(/^Pontos\s*Padrão do tipo/, "0,125");
    preencher("O que aconteceu", "Teste");
    fireEvent.click(screen.getByRole("button", { name: "Registrar ocorrência" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/até 2 casas/);
    expect(criarOcorrencia).not.toHaveBeenCalled();
  });

  test("avisa quando a pessoa não participa da gorjeta", async () => {
    abrir();
    await screen.findByText("Gorjeta de dezembro de 2026");
    preencher("Funcionário", "b");
    expect(screen.getByText(/não participa da gorjeta/)).toBeInTheDocument();
  });

  test("cancelar pede motivo", async () => {
    abrir();
    await screen.findByText("Chegou 20 min atrasado");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    const confirmar = screen.getByRole("button", { name: "Cancelar ocorrência" });
    expect(confirmar).toBeDisabled();
    preencher("Motivo do cancelamento", "Pessoa errada");
    fireEvent.click(confirmar);
    await waitFor(() => expect(cancelarOcorrencia).toHaveBeenCalledWith("o1", "Pessoa errada"));
  });

  test("ciclo com a gorjeta fechada só se consulta", async () => {
    vi.mocked(getCicloOcorrencias).mockResolvedValue(ciclo({ ciclo: { inicio: "2026-11-26", fim: "2026-12-25", situacao: "FECHADO" } }));
    abrir();
    expect(await screen.findByText(/só podem ser consultadas/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar ocorrência" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Corrigir" })).not.toBeInTheDocument();
  });

  test("só ver: sem formulário nem ações; tipos só para quem administra", async () => {
    sessao.user.modulePermissions = { "employee-occurrences": { ...tudo, create: false, edit: false, delete: false } };
    abrir();
    await screen.findByText("Chegou 20 min atrasado");
    expect(screen.queryByRole("button", { name: "Registrar ocorrência" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar" })).not.toBeInTheDocument();
    expect(screen.queryByText("Tipos de ocorrência e pontos")).not.toBeInTheDocument();
  });

  test("quem só pode editar corrige; manter os pontos gravados não pede motivo mesmo com o tipo valendo outro valor", async () => {
    sessao.user.modulePermissions = { "employee-occurrences": { ...tudo, create: false, delete: false } };
    vi.mocked(getCicloOcorrencias).mockResolvedValue(ciclo({ tipos: [{ id: "t1", nome: "Atraso", pontos: 3, ativo: true }] }));
    abrir();
    await screen.findByText("Chegou 20 min atrasado");
    expect(screen.queryByRole("button", { name: "Registrar ocorrência" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Corrigir" }));
    expect(await screen.findByText("Corrigindo a ocorrência de Ana Teste")).toBeInTheDocument();
    preencher("O que aconteceu", "Chegou 25 min atrasado");
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }));
    await waitFor(() => expect(corrigirOcorrencia).toHaveBeenCalledWith("o1", expect.objectContaining({ pontos: 2, descricao: "Chegou 25 min atrasado", motivoPontos: null })));
  });

  test("avisa quando a data é de outro ciclo", async () => {
    abrir();
    await screen.findByText("Gorjeta de dezembro de 2026");
    preencher("Data", "2026-11-20");
    expect(screen.getByText(/é de outro ciclo da gorjeta/)).toBeInTheDocument();
  });

  describe("ocorrência em R$", () => {
    test("sem a permissão de criar na gorjeta, a aba Valor em R$ não aparece", async () => {
      sessao.user.modulePermissions = { "employee-occurrences": tudo };
      abrir();
      await screen.findByText("Gorjeta de dezembro de 2026");
      expect(screen.queryByRole("tab", { name: "Valor em R$" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Registrar ocorrência" })).toBeInTheDocument();
    });

    const equipe = [
      { id: "a", nome: "Ana Teste", apelido: null, ativo: true, saidaEm: null, participaGorjeta: true },
      { id: "b", nome: "Bruno Teste", apelido: null, ativo: true, saidaEm: null, participaGorjeta: false },
      { id: "c", nome: "Carla Teste", apelido: null, ativo: true, saidaEm: null, participaGorjeta: true },
      { id: "d", nome: "Duda Teste", apelido: null, ativo: true, saidaEm: null, participaGorjeta: true },
    ];
    const abrirEmReais = async () => {
      vi.mocked(getCicloOcorrencias).mockResolvedValue(ciclo({ funcionarios: equipe }));
      abrir();
      await screen.findByText("Gorjeta de dezembro de 2026");
      fireEvent.click(screen.getByRole("tab", { name: "Valor em R$" }));
    };
    const marcar = (nome: string) => fireEvent.click(screen.getByRole("checkbox", { name: nome }));

    test("divide igual entre as pessoas marcadas e grava uma parte por pessoa", async () => {
      await abrirEmReais();
      expect(screen.queryByRole("checkbox", { name: "Bruno Teste" })).not.toBeInTheDocument();
      preencher("Valor total (R$)", "280");
      marcar("Ana Teste"); marcar("Carla Teste"); marcar("Duda Teste");
      expect(screen.getByLabelText("Parte de Ana Teste (R$)")).toHaveValue("93,34");
      expect(screen.getByLabelText("Parte de Carla Teste (R$)")).toHaveValue("93,33");
      expect(screen.getByLabelText("Parte de Duda Teste (R$)")).toHaveValue("93,33");
      expect(screen.getByText(/dividido entre 3 pessoas/)).toBeInTheDocument();
      preencher("O que foi cobrado errado", "Erros de cobrança do salão");
      fireEvent.click(screen.getByRole("button", { name: "Registrar cobrança" }));
      await waitFor(() => expect(criarCobrancaOcorrencia).toHaveBeenCalledWith({
        data: "2026-11-30", descricao: "Erros de cobrança do salão", referencia: null, valorTotal: 280,
        divisao: [{ employeeId: "a", valor: 93.34 }, { employeeId: "c", valor: 93.33 }, { employeeId: "d", valor: 93.33 }],
      }));
    });

    test("ajuste que não fecha a soma não é enviado; Dividir igual refaz as partes", async () => {
      await abrirEmReais();
      preencher("Valor total (R$)", "280,00");
      marcar("Ana Teste"); marcar("Carla Teste");
      preencher("Parte de Ana Teste (R$)", "100");
      expect(screen.getByText(/faltam R\$\s?40,00/)).toBeInTheDocument();
      preencher("O que foi cobrado errado", "Mesa 12 sem a sobremesa");
      fireEvent.click(screen.getByRole("button", { name: "Registrar cobrança" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/somam R\$\s?240,00/);
      expect(criarCobrancaOcorrencia).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Dividir igual" }));
      expect(screen.getByLabelText("Parte de Ana Teste (R$)")).toHaveValue("140,00");
      preencher("Parte de Ana Teste (R$)", "180");
      preencher("Parte de Carla Teste (R$)", "100");
      fireEvent.click(screen.getByRole("button", { name: "Registrar cobrança" }));
      await waitFor(() => expect(criarCobrancaOcorrencia).toHaveBeenCalledWith(expect.objectContaining({
        divisao: [{ employeeId: "a", valor: 180 }, { employeeId: "c", valor: 100 }],
      })));
    });

    test("cobranças do ciclo aparecem na lista e no placar", async () => {
      const cobranca = (o: Partial<TipCobranca>): TipCobranca => ({
        id: "c1", employeeId: "c", nome: "Carla Teste", ocorrenciaEm: "2026-11-28", referencia: null,
        descricao: "Erros de cobrança do salão (rateio de R$ 280,00 entre 3)", valorTotal: 93.33, jaDescontado: 0, perdoado: 0,
        saldo: 93.33, status: "ABERTA", parcelas: [], lancadoEm: "2026-11-30T12:00:00Z", lancadoPor: "Gerente",
        canceladoEm: null, canceladoPor: null, motivoCancelamento: null, ...o,
      });
      vi.mocked(getCicloOcorrencias).mockResolvedValue(ciclo({
        funcionarios: equipe,
        cobrancas: [cobranca({}), cobranca({ id: "c2", status: "CANCELADA", valorTotal: 50, canceladoPor: "Gerente", motivoCancelamento: "Lançada errado" })],
      }));
      abrir();
      expect(await screen.findByText("Cobranças em R$ do ciclo")).toBeInTheDocument();
      const placar = screen.getByRole("complementary", { name: /Descontos no ciclo/ });
      expect(within(placar).getByRole("button", { name: /Carla Teste/ })).toHaveTextContent(/1 cobrança.*R\$\s?93,33/);
      expect(screen.getByText(/Cancelada por Gerente: Lançada errado/)).toBeInTheDocument();
    });
  });

  test("quem administra cadastra tipos", async () => {
    sessao.user.modulePermissions = { "employee-occurrences": { ...tudo, admin: true } };
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Gerenciar/ }));
    const novo = screen.getByRole("form", { name: "Novo tipo de ocorrência" });
    fireEvent.change(within(novo).getByLabelText("Novo tipo"), { target: { value: "Celular no salão" } });
    fireEvent.change(within(novo).getByLabelText(/^Pontos/), { target: { value: "0,5" } });
    fireEvent.click(within(novo).getByRole("button", { name: "Adicionar tipo" }));
    await waitFor(() => expect(criarTipoOcorrencia).toHaveBeenCalledWith({ nome: "Celular no salão", pontos: 0.5 }));
    expect(within(novo).getByLabelText(/^Pontos/)).not.toHaveAttribute("step");
  });
});
