import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Aviso, BarraTopo, CampoCodigo, ChipStatus, Janela, MesaTile, Passo, Seletor, TecladoPIN, formatarCodigo, iniciais } from "..";

function Pin({ aoConfirmar }: { aoConfirmar: (pin: string) => void }) {
  const [valor, setValor] = useState("");
  return <><TecladoPIN valor={valor} aoMudar={setValor} aoConfirmar={() => aoConfirmar(valor)} /><label>Motivo<input /></label></>;
}

describe("código de pareamento", () => {
  it("formata com hífen e descarta o que não existe no alfabeto", () => {
    expect(formatarCodigo("abcd ef23")).toBe("ABCD-EF23");
    expect(formatarCodigo("0O1IL-ab")).toBe("AB");
    expect(formatarCodigo("abcdefgh9999")).toBe("ABCD-EFGH");
  });

  it("avisa o valor já formatado", () => {
    const aoMudar = vi.fn();
    render(<CampoCodigo rotulo="Código de pareamento" valor="" aoMudar={aoMudar} />);
    fireEvent.change(screen.getByLabelText("Código de pareamento"), { target: { value: "wxyz23" } });
    expect(aoMudar).toHaveBeenCalledWith("WXYZ-23");
  });
});

describe("teclado do PIN", () => {
  it("só confirma com 6 dígitos, no toque e no teclado físico, sem mostrar o que foi digitado", () => {
    const aoConfirmar = vi.fn();
    render(<Pin aoConfirmar={aoConfirmar} />);
    const confirmar = screen.getByRole("button", { name: "Confirmar" });
    for (const d of ["4", "8", "1"]) fireEvent.click(screen.getByRole("button", { name: d }));
    expect(confirmar).toBeDisabled();
    expect(screen.getByText("3 de 6 dígitos")).toBeInTheDocument();
    for (const d of ["5", "9", "2", "7"]) fireEvent.keyDown(window, { key: d });
    expect(screen.getByText("6 de 6 dígitos")).toBeInTheDocument();
    expect(screen.queryByText("481592")).not.toBeInTheDocument();
    fireEvent.click(confirmar);
    expect(aoConfirmar).toHaveBeenCalledWith("481592");
    fireEvent.keyDown(window, { key: "Backspace" });
    expect(screen.getByText("5 de 6 dígitos")).toBeInTheDocument();
  });

  it("não rouba o que se digita em outro campo", () => {
    render(<Pin aoConfirmar={() => {}} />);
    fireEvent.keyDown(screen.getByLabelText("Motivo"), { key: "7" });
    expect(screen.getByText("0 de 6 dígitos")).toBeInTheDocument();
  });
});

describe("nada comunicado só por cor", () => {
  it("mesa diz o estado e os detalhes no nome acessível", () => {
    render(<><MesaTile numero={7} situacao="livre" /><MesaTile numero={12} situacao="ocupada" detalhes={["41 min", "R$ 156"]} /><MesaTile numero={17} situacao="conta" /></>);
    expect(screen.getByRole("button", { name: "Mesa 7, livre" })).toHaveTextContent("07livre");
    expect(screen.getByRole("button", { name: "Mesa 12, ocupada, 41 min, R$ 156" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mesa 17, conta pedida" })).toHaveTextContent("conta pedida");
  });

  it("chip e aviso têm texto; o erro é anunciado", () => {
    render(<><ChipStatus situacao="contingencia" naFila={3} /><Aviso tom="erro" titulo="Pagamento recusado" /></>);
    expect(screen.getByText("Contingência · 3 na fila")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Pagamento recusado");
  });

  it("seletor marca a ativa e trava a bloqueada", () => {
    const aoMudar = vi.fn();
    render(<Seletor rotulo="Turno" valor="2" aoMudar={aoMudar} opcoes={[{ valor: "1", rotulo: "1º · fechado", bloqueada: true }, { valor: "2", rotulo: "2º turno" }]} />);
    expect(screen.getByRole("button", { name: "1º · fechado" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "2º turno" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("controles", () => {
  it("passo não vai abaixo do mínimo", () => {
    const aoMudar = vi.fn();
    render(<Passo rotulo="quantidade" valor={1} aoMudar={aoMudar} />);
    expect(screen.getByRole("button", { name: "Diminuir quantidade" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Aumentar quantidade" }));
    expect(aoMudar).toHaveBeenCalledWith(2);
  });

  it("janela é um diálogo e fecha no Esc", () => {
    const aoFechar = vi.fn();
    render(<Janela aberta aoFechar={aoFechar} titulo="PIN do gerente">conteúdo</Janela>);
    const dialogo = screen.getByRole("dialog", { name: "PIN do gerente" });
    expect(dialogo).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(dialogo, { key: "Escape" });
    expect(aoFechar).toHaveBeenCalled();
  });

  it("ao fechar, o foco volta para o botão que abriu", async () => {
    function Exemplo() {
      const [aberta, setAberta] = useState(false);
      return <><button onClick={() => setAberta(true)}>Abrir</button><Janela aberta={aberta} aoFechar={() => setAberta(false)} titulo="PIN">x</Janela></>;
    }
    render(<Exemplo />);
    const abrir = screen.getByRole("button", { name: "Abrir" });
    abrir.focus();
    fireEvent.click(abrir);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(abrir).toHaveFocus());
  });

  it("barra de contexto tem voltar com nome", () => {
    const aoVoltar = vi.fn();
    render(<BarraTopo titulo="Mesa 12" aoVoltar={aoVoltar} />);
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(aoVoltar).toHaveBeenCalled();
  });

  it("iniciais do atendente", () => {
    expect(iniciais("Maria Clara Souza")).toBe("MS");
    expect(iniciais("Ana")).toBe("AN");
  });
});

describe("teclado do PIN dentro de uma janela", () => {
  it("começa com o foco no teclado, e o Enter confirma em vez de fechar", async () => {
    const aoConfirmar = vi.fn();
    const aoFechar = vi.fn();
    render(<Janela aberta aoFechar={aoFechar} titulo="PIN do gerente"><Pin aoConfirmar={aoConfirmar} /></Janela>);
    await waitFor(() => expect(document.activeElement).toHaveClass("sh-teclado"));
    for (const d of ["4", "8", "1", "5", "9", "2"]) fireEvent.keyDown(document.activeElement!, { key: d });
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(aoConfirmar).toHaveBeenCalledWith("481592");
    expect(aoFechar).not.toHaveBeenCalled();
  });
});
