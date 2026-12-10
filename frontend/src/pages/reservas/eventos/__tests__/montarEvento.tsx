// Montagem comum dos testes da tela de um evento.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect } from "vitest";

import { HideValuesProvider } from "../../../../design-system";
import { DetalheDoEvento } from "../DetalheDoEvento";

export const abrirEvento = () => render(
  <HideValuesProvider>
    <MemoryRouter initialEntries={["/reservas/eventos/r1"]}>
      <Routes><Route path="/reservas/eventos/:id" element={<DetalheDoEvento />} /></Routes>
    </MemoryRouter>
  </HideValuesProvider>,
);
export const esperarEvento = () => screen.findByRole("heading", { level: 1, name: "Cliente Teste" });
export const regiao = (name: string) => screen.getByRole("region", { name });
export const botao = (name: string | RegExp) => screen.getByRole("button", { name });
export const semBotao = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
export const preencher = (rotulo: string | RegExp, valor: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });
export const tudo = { view: true, create: true, edit: true, delete: true, approve: true, admin: false };
export const soVer = { view: true, create: false, edit: false, delete: false, approve: false, admin: false };
