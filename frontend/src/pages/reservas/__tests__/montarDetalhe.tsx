// Montagem comum dos testes da tela de detalhe.
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { HideValuesProvider } from "../../../design-system";
import { DetalheDaReserva } from "../DetalheDaReserva";

export const abrirDetalhe = () => render(
  <HideValuesProvider>
    <MemoryRouter initialEntries={["/reservas/r1"]}>
      <Routes><Route path="/reservas/:id" element={<DetalheDaReserva />} /></Routes>
    </MemoryRouter>
  </HideValuesProvider>,
);
export const esperarFicha = () => screen.findByRole("heading", { level: 1, name: "Cliente Teste" });

export const tudo = { view: true, create: true, edit: true, delete: false, approve: true, admin: false };
