// Operação → Painel de eventos: os eventos do centro de convenções, do teatro e os grupos com
// pacote, com o histórico de cada um e a sugestão de buffet de cada dia.
import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { getEventSeriesList, type EventSeriesSummary } from "../../../api/client";
import { useSession } from "../../../context/SessionContext";
import { Alert, Tabs } from "../../../design-system";
import { hasPermission } from "../../../lib/permissions";
import { Agenda } from "./Agenda";
import { ConfigEventos } from "./ConfigEventos";
import { FichaEvento } from "./FichaEvento";
import { ListaEventos } from "./ListaEventos";
import { PesquisaEventos, pesquisaPronta } from "./PesquisaEventos";
import { hojeIso, opcoesDeAno } from "./formato";
import "./eventos.css";

const MODULO = "events";
const ABAS = [
  { value: "agenda", label: "Agenda do mês" },
  { value: "pesquisa", label: "Pesquisa" },
  { value: "eventos", label: "Eventos e histórico" },
  { value: "config", label: "Configuração" },
];

export function PainelEventos() {
  const { user } = useSession();
  const podeCriar = hasPermission(user, MODULO, "create");
  const podeEditar = hasPermission(user, MODULO, "edit");
  const podeExcluir = hasPermission(user, MODULO, "delete");
  const podeAdministrar = hasPermission(user, MODULO, "admin");

  const [aba, setAba] = useState("agenda");
  const [series, setSeries] = useState<EventSeriesSummary[]>([]);
  const [serieAberta, setSerieAberta] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [termo, setTermo] = useState("");
  const [ano, setAno] = useState("");

  // Começar a pesquisar leva para o resultado, de qualquer aba.
  const pesquisar = (novoTermo: string, novoAno: string) => {
    setTermo(novoTermo);
    setAno(novoAno);
    if (pesquisaPronta(novoTermo, novoAno)) { setAba("pesquisa"); setSerieAberta(null); }
  };

  const carregarSeries = useCallback(() => {
    getEventSeriesList().then(setSeries).catch((x) => setErro(x instanceof Error ? x.message : "Não foi possível carregar os eventos."));
  }, []);
  useEffect(() => { carregarSeries(); }, [carregarSeries]);

  const abrirEvento = useCallback((id: string) => {
    setSerieAberta(id);
    setAba("eventos");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  return (
    <div className="evt-pagina">
      <div className="evt-pesquisa" role="search">
        <label className="evt-busca">
          <Search size={16} aria-hidden />
          <input type="search" value={termo} maxLength={100} onChange={(e) => pesquisar(e.target.value, ano)}
            placeholder="Pesquisar evento ou organizador" aria-label="Pesquisar evento ou organizador" />
        </label>
        <select className="evt-ano" value={ano} onChange={(e) => pesquisar(termo, e.target.value)} aria-label="Ano do evento">
          <option value="">Todos os anos</option>
          {opcoesDeAno(hojeIso()).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      <Tabs tabs={ABAS} value={aba} onChange={(v) => { setAba(v); if (v !== "eventos") setSerieAberta(null); }} />
      {erro && <Alert tone="error">{erro}</Alert>}
      {aba === "agenda" && <Agenda podeEditar={podeEditar} podeCriar={podeCriar} onAbrirEvento={abrirEvento} />}
      {aba === "pesquisa" && <PesquisaEventos termo={termo} ano={ano} podeEditar={podeEditar} onAbrir={abrirEvento} />}
      {aba === "eventos" && (serieAberta ? (
        <FichaEvento seriesId={serieAberta} todas={series} podeEditar={podeEditar} podeExcluir={podeExcluir}
          onVoltar={() => setSerieAberta(null)} onAbrir={abrirEvento} onMudou={carregarSeries} />
      ) : <ListaEventos series={series} onAbrir={abrirEvento} />)}
      {aba === "config" && <ConfigEventos podeAlterar={podeAdministrar} />}
    </div>
  );
}
