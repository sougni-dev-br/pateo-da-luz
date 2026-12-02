import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import type { EventEditionDetail } from "../../../../api/client";

vi.mock("../../../../api/client", () => ({ saveEventEdition: vi.fn(async () => ({ ok: true })) }));

import { saveEventEdition } from "../../../../api/client";
import { NomeDaEdicao } from "../NomeDaEdicao";

// Eventos fictícios (repositório público).
const edicao = { id: "e1", title: "Feira de Exemplo", announcedAudience: 900, floor: "4º andar", contact: "Contato Modelo", notes: "Anotação" } as EventEditionDetail;

describe("nome da edição", () => {
  test("muda o nome sem apagar o resto da edição", async () => {
    const onSalvo = vi.fn();
    render(<NomeDaEdicao edicao={edicao} onSalvo={onSalvo} />);
    fireEvent.click(screen.getByRole("button", { name: "Alterar nome ou número da edição" }));
    fireEvent.change(screen.getByLabelText(/^Nome desta edição/), { target: { value: " 22ª Feira de Exemplo " } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar nome" }));
    await waitFor(() => expect(onSalvo).toHaveBeenCalled());
    expect(saveEventEdition).toHaveBeenCalledWith("e1", { title: "22ª Feira de Exemplo", announcedAudience: 900, floor: "4º andar", contact: "Contato Modelo", notes: "Anotação" });
  });
});
