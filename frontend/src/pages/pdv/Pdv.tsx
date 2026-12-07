import { ClipboardList, LogOut, MonitorSmartphone, Settings } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { pdv, type EstadoPdv } from "../../api/pdv";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { centavos, reais } from "../../lib/dinheiro";
import { Lancamento } from "./Lancamento";
import { MapaDeMesas } from "./MapaDeMesas";
import { MinhaSenhaDoPdv } from "./MinhaSenhaDoPdv";
import "./pdv.css";
import { useAcao } from "./useAcao";

/** Entrada do PDV: turno do caixa → terminal → mapa de mesas → conta. */
export function Pdv() {
  const { user } = useSession();
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const { erro, rodar } = useAcao();
  const [parametros, setParametros] = useSearchParams();
  const contaAberta = parametros.get("conta");

  const recarregar = useCallback(() => rodar(async () => setEstado(await pdv.estado())), [rodar]);
  useEffect(() => { void recarregar(); }, [recarregar]);

  const abrirConta = (pedidoId: string | null) => {
    const proximos = new URLSearchParams(parametros);
    if (pedidoId) proximos.set("conta", pedidoId);
    else proximos.delete("conta");
    setParametros(proximos);
  };

  if (!estado) {
    return (
      <div className="pdv">
        {erro ? <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void recarregar()}>Tentar de novo</Button></Alert> : <p className="pdv-muted">Carregando o PDV…</p>}
      </div>
    );
  }

  const pode = {
    turno: hasPermission(user, "pdv-turno", "create"),
    verTurno: hasPermission(user, "pdv-turno", "view"),
    cadastros: hasPermission(user, "pdv-cadastros", "view"),
    vender: hasPermission(user, "pdv", "create"),
  };

  if (!estado.turno) return <AberturaDoTurno podeAbrir={pode.turno} aoAbrir={recarregar} />;
  if (!estado.sessao) return <EscolhaDoTerminal estado={estado} podeCadastrar={pode.cadastros} podeVender={pode.vender} aoEntrar={recarregar} />;

  return (
    <div className="pdv">
      <header className="pdv-barra">
        <div className="pdv-barra-info">
          <strong>{estado.turno.numero}º turno</strong>
          <span>{estado.sessao.terminal.nome}</span>
        </div>
        <nav className="pdv-barra-acoes" aria-label="Atalhos do PDV">
          {pode.verTurno && <Link className="pdv-link" to="/pdv/turno"><ClipboardList size={16} aria-hidden /> Turno do caixa</Link>}
          {pode.cadastros && <Link className="pdv-link" to="/pdv/cadastros"><Settings size={16} aria-hidden /> Cadastros</Link>}
          <button type="button" className="pdv-link" onClick={() => void rodar(async () => { await pdv.encerrarSessao(estado.sessao!.id); await recarregar(); })}>
            <LogOut size={16} aria-hidden /> Sair do terminal
          </button>
        </nav>
      </header>
      {erro && <Alert tone="error">{erro}</Alert>}
      {contaAberta
        ? <Lancamento pedidoId={contaAberta} configuracao={estado.configuracao} aoVoltar={() => abrirConta(null)} aoTrocarDeConta={abrirConta} />
        : <MapaDeMesas sessaoId={estado.sessao.id} podeVender={pode.vender} aoAbrirConta={abrirConta} />}
    </div>
  );
}

function AberturaDoTurno({ podeAbrir, aoAbrir }: { podeAbrir: boolean; aoAbrir: () => void }) {
  const [numero, setNumero] = useState<1 | 2>(new Date().getHours() < 16 ? 1 : 2);
  const [fundo, setFundo] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();

  if (!podeAbrir) {
    return (
      <div className="pdv">
        <EmptyState title="O caixa ainda não foi aberto" description="Peça a quem tem a permissão “PDV: turno do caixa” para abrir o turno antes de começar a vender." />
      </div>
    );
  }

  async function abrir(e: FormEvent) {
    e.preventDefault();
    const c = centavos(fundo || "0");
    if (Number.isNaN(c) || c < 0) return setErro("Informe o fundo de troco em reais, por exemplo 200,00.");
    const ok = await rodar(() => pdv.abrirTurno(numero, (c / 100).toFixed(2)));
    if (ok) aoAbrir();
  }

  return (
    <div className="pdv pdv-centro">
      <form className="pdv-cartao pdv-abertura" onSubmit={abrir}>
        <h1>Abrir o caixa</h1>
        <p className="pdv-muted">O turno do PDV é separado do formulário do Caixa Operacional Diário e não grava no faturamento.</p>
        <fieldset className="pdv-segmentos">
          <legend>Turno</legend>
          {([1, 2] as const).map((n) => (
            <label key={n} className={numero === n ? "ativo" : ""}>
              <input type="radio" name="turno" checked={numero === n} onChange={() => setNumero(n)} /> {n}º turno
            </label>
          ))}
        </fieldset>
        <TextField label="Fundo de troco (R$)" inputMode="decimal" value={fundo} onChange={(e) => setFundo(e.target.value)} placeholder="0,00" autoFocus
          hint={fundo && !Number.isNaN(centavos(fundo)) ? reais(centavos(fundo)) : "Dinheiro na gaveta antes da primeira venda"} />
        {erro && <Alert tone="error">{erro}</Alert>}
        <Button type="submit" disabled={ocupado}>{ocupado ? "Abrindo…" : "Abrir o turno"}</Button>
      </form>
    </div>
  );
}

function EscolhaDoTerminal({ estado, podeCadastrar, podeVender, aoEntrar }: { estado: EstadoPdv; podeCadastrar: boolean; podeVender: boolean; aoEntrar: () => void }) {
  const { ocupado, erro, rodar } = useAcao();
  const entrar = async (terminalId: string) => {
    const ok = await rodar(() => pdv.abrirSessao(terminalId));
    if (ok) aoEntrar();
  };
  return (
    <div className="pdv pdv-centro">
      <section className="pdv-cartao pdv-abertura" aria-labelledby="pdv-terminal-titulo">
        <h1 id="pdv-terminal-titulo">Em qual terminal você está?</h1>
        <p className="pdv-muted">{estado.turno!.numero}º turno aberto. Cada operador vende em um terminal por vez.</p>
        {!podeVender && <Alert tone="warning">Você pode consultar o PDV, mas não tem permissão para vender.</Alert>}
        {estado.terminais.length === 0 ? (
          <Alert tone="warning">
            Nenhum terminal cadastrado.{" "}
            {podeCadastrar ? <Link to="/pdv/cadastros?aba=terminais">Cadastrar um terminal</Link> : "Peça a quem cuida dos cadastros do PDV para cadastrar."}
          </Alert>
        ) : (
          <div className="pdv-terminais">
            {estado.terminais.map((t) => (
              <button key={t.id} type="button" className="pdv-terminal" disabled={ocupado || !podeVender} onClick={() => void entrar(t.id)}>
                <MonitorSmartphone size={22} aria-hidden />
                <strong>{t.nome}</strong>
                <small>{t.tipo === "CAIXA" ? "Caixa" : "Garçom"}</small>
              </button>
            ))}
          </div>
        )}
        {erro && <Alert tone="error">{erro}</Alert>}
      </section>
      {podeVender && <MinhaSenhaDoPdv />}
    </div>
  );
}
