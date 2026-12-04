import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { HideValuesProvider } from "../../../../design-system";
import { Clientes } from "../Clientes";
import { FichaDoCliente } from "../FichaDoCliente";
import { NovoCliente } from "../NovoCliente";

function Endereco() {
  const { pathname, search } = useLocation();
  return <output data-testid="endereco">{pathname + search}</output>;
}

export const abrir = (endereco: string | { pathname: string; search?: string; state?: unknown }) => render(
  <HideValuesProvider>
    <MemoryRouter initialEntries={[endereco]}>
      <Routes>
        <Route path="/reservas/clientes" element={<Clientes />} />
        <Route path="/reservas/clientes/novo" element={<NovoCliente />} />
        <Route path="/reservas/clientes/:id" element={<FichaDoCliente />} />
      </Routes>
      <Endereco />
    </MemoryRouter>
  </HideValuesProvider>,
);
