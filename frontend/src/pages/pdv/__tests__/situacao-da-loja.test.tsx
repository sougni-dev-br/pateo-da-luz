// Chips e aviso da loja (tela 7 do Shine PDV): o que aparece em cada situação.
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import type { SituacaoDaLojaNoServidor } from "../../../api/pdv";
import { AvisoDaLoja, ChipsDaLoja } from "../SituacaoDaLoja";

const base: SituacaoDaLojaNoServidor = { restaurante: "Restaurante Modelo", internet: true, emiteNota: true, notasNaFila: 0, notasRecusadas: 0 };

describe("situação da loja na tela", () => {
  test("tudo em ordem: dois chips e nenhum aviso", () => {
    render(<><ChipsDaLoja situacao={base} /><AvisoDaLoja situacao={base} /></>);
    expect(screen.getByText("Internet ok")).toBeInTheDocument();
    expect(screen.getByText("SEFAZ ok")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("sem internet: avisa que a venda segue e mostra a fila", () => {
    const situacao = { ...base, internet: false, notasNaFila: 2 };
    render(<><ChipsDaLoja situacao={situacao} /><AvisoDaLoja situacao={situacao} /></>);
    expect(screen.getByText("Sem internet")).toBeInTheDocument();
    expect(screen.getByText("Contingência · 2 na fila")).toBeInTheDocument();
    expect(screen.getByText("Sem internet: a venda segue e a nota sai em contingência")).toBeInTheDocument();
    expect(screen.queryByText("SEFAZ ok")).toBeNull();
  });

  test("sem nota fiscal configurada não fala de SEFAZ", () => {
    const situacao = { ...base, internet: false, emiteNota: false };
    render(<><ChipsDaLoja situacao={situacao} /><AvisoDaLoja situacao={situacao} /></>);
    expect(screen.getByText("Sem internet: a venda segue")).toBeInTheDocument();
  });

  test("nota recusada na contingência pede alguém", () => {
    const situacao = { ...base, notasRecusadas: 1 };
    render(<AvisoDaLoja situacao={situacao} />);
    expect(screen.getByText("1 nota em contingência recusada pela SEFAZ")).toBeInTheDocument();
  });

  test("no atendimento só aparece quando há problema", () => {
    const { container } = render(<ChipsDaLoja situacao={base} soProblemas />);
    expect(container).toBeEmptyDOMElement();
  });
});
