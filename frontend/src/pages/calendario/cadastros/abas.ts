export const ABAS = [
  { value: "categorias", label: "Categorias" }, { value: "datas", label: "Datas comemorativas" }, { value: "grupos", label: "Grupos" }, { value: "lousa", label: "Lousa (TV)" },
] as const;

export type AbaDoCadastro = (typeof ABAS)[number]["value"];
export const abaValida = (v: string | null): v is AbaDoCadastro => ABAS.some((a) => a.value === v);

/** A lousa tem permissão própria; os outros cadastros são de quem administra o Calendário. */
export const abasPermitidas = (calendario: boolean, lousa: boolean): AbaDoCadastro[] =>
  ABAS.map((a) => a.value).filter((a) => (a === "lousa" ? lousa : calendario));
