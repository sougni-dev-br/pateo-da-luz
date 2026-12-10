// @vitest-environment jsdom
// O /pdv-terminal é montado fora do BrowserRouter do ERP (página pública e servidor da loja), mas a gestão do aparelho
// usa o endereço para guardar a aba. Sem roteador próprio, abrir a gestão deixava a tela em branco.
import { cleanup, render, screen } from "@testing-library/react";
import { useSearchParams } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { paginaPublicaDe } from "../../../paginasPublicas";
import { TerminalDoPdv } from "../TerminalDoPdv";

vi.mock("../PdvTerminal", () => ({
  default: function TelaQueUsaOEndereco() {
    const [parametros] = useSearchParams();
    return <p>aba: {parametros.get("aba") ?? "turno"}</p>;
  }
}));

afterEach(cleanup);

describe("terminal do PDV fora do ERP", () => {
  it("no servidor da loja, as telas têm roteador", async () => {
    render(<TerminalDoPdv />);
    expect(await screen.findByText("aba: turno")).toBeTruthy();
  });

  it("na página pública do ERP também", async () => {
    render(paginaPublicaDe("/pdv-terminal")!);
    expect(await screen.findByText("aba: turno")).toBeTruthy();
  });
});
