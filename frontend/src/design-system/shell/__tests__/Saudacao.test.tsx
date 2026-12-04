import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Saudacao } from "../Saudacao";

describe("Saudacao", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 11, 59, 30));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("mostra a saudação do horário, o primeiro nome e o aviso", () => {
    render(<Saudacao nome="Maria da Silva" />);
    expect(screen.getByText("Bom dia, Maria!")).toBeInTheDocument();
    expect(
      screen.getByText("Seja bem-vindo ao ERP interno do Pateo da Luz. Use com responsabilidade.")
    ).toBeInTheDocument();
  });

  test("troca a saudação quando o horário vira com a tela aberta", () => {
    render(<Saudacao nome="Maria" />);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("Boa tarde, Maria!")).toBeInTheDocument();
  });

  test("sem nome, cumprimenta sem vírgula sobrando", () => {
    render(<Saudacao nome="" />);
    expect(screen.getByText("Bom dia!")).toBeInTheDocument();
  });
});
