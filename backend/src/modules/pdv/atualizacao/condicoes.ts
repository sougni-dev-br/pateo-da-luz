// O que precisa estar em ordem para a loja trocar de versão (plano §3, item 4). A tela mostra qual não está,
// em vez de deixar o gestor começar e falhar no meio.
export type EntradaDasCondicoes = {
  turnoAberto: boolean;
  /** Notas em contingência ou sem resposta da SEFAZ. */
  notasPendentes: number;
  /** Comandas que ainda não saíram na impressora. */
  impressoesPendentes: number;
  espacoLivre: number;
  /** Pacote, descompactado, mais o backup do banco. */
  espacoNecessario: number;
};

export type Condicao = { id: "turno" | "notas" | "impressao" | "disco"; ok: boolean; texto: string };
export type Condicoes = { pode: boolean; itens: Condicao[] };

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const emMb = (bytes: number) => `${Math.ceil(bytes / 1024 ** 2)} MB`;

export function avaliarCondicoes(e: EntradaDasCondicoes): Condicoes {
  const itens: Condicao[] = [
    { id: "turno", ok: !e.turnoAberto, texto: e.turnoAberto ? "O turno de caixa precisa estar fechado." : "Turno de caixa fechado." },
    {
      id: "notas",
      ok: e.notasPendentes === 0,
      texto: e.notasPendentes === 0
        ? "Nenhuma nota fiscal pendente."
        : `${plural(e.notasPendentes, "nota fiscal ainda não foi transmitida", "notas fiscais ainda não foram transmitidas")} à SEFAZ.`,
    },
    {
      id: "impressao",
      ok: e.impressoesPendentes === 0,
      texto: e.impressoesPendentes === 0
        ? "Nenhuma comanda esperando a impressora."
        : `${plural(e.impressoesPendentes, "comanda ainda não saiu", "comandas ainda não saíram")} na impressora.`,
    },
    {
      id: "disco",
      ok: e.espacoLivre >= e.espacoNecessario,
      texto: e.espacoLivre >= e.espacoNecessario
        ? "Espaço em disco suficiente."
        : `Falta espaço em disco: há ${emMb(e.espacoLivre)} livres e são necessários ${emMb(e.espacoNecessario)}.`,
    },
  ];
  return { pode: itens.every((i) => i.ok), itens };
}
