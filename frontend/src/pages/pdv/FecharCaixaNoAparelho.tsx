// Fechar o caixa pelo aparelho, sem administrar o PDV: encerrar as vendas, contar às cegas e conferir, com o nome e a
// senha de quem faz. O que cada um pode é decidido no servidor, a cada ação.
import { Lock } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { pdv, type CaixasDoTurno as Lista } from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import { BarraTopo } from "../../ui";
import { CaixasDoTurno } from "./CaixasDoTurno";
import { mensagemDe, useAcao } from "./useAcao";

export function FecharCaixaNoAparelho({ pessoa, aoSair }: { pessoa: { id: string; nome: string }; aoSair: () => void }) {
  const [listas, setListas] = useState<Lista[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // Turno conferido sai da lista do servidor; aqui ele fica na tela para imprimir o fechamento.
  const vistos = useRef(new Set<string>());

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      for (const turnoId of (await pdv.turnosAFechar()).turnos) vistos.current.add(turnoId);
      setListas(await Promise.all([...vistos.current].map((turnoId) => pdv.caixas(turnoId))));
    } catch (falha) {
      setErro(mensagemDe(falha));
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  return (
    <main className="sh sh-inicio">
      <BarraTopo titulo="Fechar caixa" subtitulo={pessoa.nome} aoVoltar={aoSair} />
      <div className="pdv pdvt-caixa">
        {erro && <Alert tone="error" role="alert">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert>}
        {!listas && !erro && <p className="pdv-muted">Carregando os caixas…</p>}
        {listas?.length === 0 && <Alert tone="info">Não há caixa para fechar.</Alert>}
        {listas?.map((lista) => (
          <section key={lista.turno.id}>
            <h2>{lista.turno.numero}º turno</h2>
            {lista.possoEncerrar && <Encerrar turnoId={lista.turno.id} aoEncerrar={() => void carregar()} />}
            <CaixasDoTurno lista={lista} euId={pessoa.id} podeEntregar pedeSenha semAbrirCaixa aoMudar={() => void carregar()} />
          </section>
        ))}
      </div>
    </main>
  );
}

function Encerrar({ turnoId, aoEncerrar }: { turnoId: string; aoEncerrar: () => void }) {
  const [observacao, setObservacao] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const { ocupado, erro, rodar } = useAcao();
  async function encerrar(e: FormEvent) {
    e.preventDefault();
    if (!confirmando) return setConfirmando(true);
    const ok = await rodar(() => pdv.encerrarVendas(turnoId, observacao.trim() || undefined));
    if (ok !== null) aoEncerrar();
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={encerrar} aria-label="Encerrar as vendas">
      <h3><Lock size={16} aria-hidden /> Encerrar as vendas</h3>
      <p className="pdv-muted">Depois de encerrar, ninguém vende neste turno. Em seguida o caixa é contado e conferido.</p>
      <TextField label="Observação (opcional)" value={observacao} maxLength={300} onChange={(e) => setObservacao(e.target.value)} />
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={ocupado}>{ocupado ? "Encerrando…" : confirmando ? "Sim, encerrar as vendas" : "Encerrar as vendas"}</Button>
    </form>
  );
}
