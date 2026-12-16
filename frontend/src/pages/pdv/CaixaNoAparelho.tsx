import { useCallback, useEffect, useState } from "react";

import { aparelhoPdv, pdv, type CaixasDoTurno as ListaDeCaixas, type EuNoPdv } from "../../api/pdv";
import { Alert, Button, Tabs, abaDoPainel, idDoPainel } from "../../design-system";
import { CaixasDoTurno, Movimento } from "./CaixasDoTurno";
import { CuponsDoDia } from "./CuponsDoDia";
import { podeNoPdv } from "./useEuNoPdv";

const ABAS = [{ value: "caixa", label: "Meu caixa" }, { value: "cupons", label: "Cupons" }];
const ID = "pdvt-caixa";

/**
 * Caixa no aparelho: abrir o próprio caixa (por pessoa), sangria e suprimento, entrega às cegas e conferência, e os
 * cupons do dia, com cancelamento e ocorrência, sempre como a pessoa identificada. Abrir e encerrar o turno ficam na
 * gestão. Quem pode o quê decide o servidor; as permissões lidas aqui só escolhem os botões.
 */
export function CaixaNoAparelho({ turnoId, euId, diaDoTurno, identificando = false, abaInicial, aoAbrirConta }: {
  turnoId: string; euId: string; diaDoTurno?: string | null; identificando?: boolean; abaInicial?: "cupons";
  aoAbrirConta?: (pedidoId: string) => void;
}) {
  const [lista, setLista] = useState<ListaDeCaixas | null>(null);
  const [eu, setEu] = useState<EuNoPdv | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aba, setAba] = useState<string>(abaInicial ?? "caixa");

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setLista(await pdv.caixas(turnoId));
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível carregar os caixas.");
    }
  }, [turnoId]);
  useEffect(() => { void carregar(); }, [carregar]);

  // Sem a resposta, ficam só os caixas: os cupons dependem de saber o que a pessoa pode, e a tela avisa.
  const [semPermissoes, setSemPermissoes] = useState(false);
  const [leitura, setLeitura] = useState(0);
  useEffect(() => {
    let vivo = true;
    setSemPermissoes(false);
    aparelhoPdv.pessoa().then((lido) => { if (vivo) setEu(lido); }).catch(() => { if (vivo) setSemPermissoes(true); });
    return () => { vivo = false; };
  }, [leitura]);

  const veCupons = podeNoPdv(eu, "pdv-turno", "view");
  const cancela = podeNoPdv(eu, "pdv-fiscal", "approve");
  const noCupons = veCupons && aba === "cupons";

  const caixas = !lista
    ? (erro
      ? <Alert tone="error" role="alert">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert>
      : <p className="pdv-muted">Carregando os caixas…</p>)
    : (
      <>
        {erro && <Alert tone="error" role="alert">{erro}</Alert>}
        <CaixasDoTurno lista={lista} euId={euId} podeEntregar pedeSenha aoMudar={() => void carregar()} />
        {lista.turno.status === "ABERTO" && <Movimento turnoId={turnoId} caixas={lista} aoSalvar={() => void carregar()} noAparelho identificando={identificando} />}
      </>
    );

  return (
    <div className={noCupons ? "pdvt-caixa pdvt-caixa--largo" : "pdvt-caixa"}>
      {semPermissoes && (
        <Alert tone="warning">Não foi possível carregar os cupons. <Button size="sm" variant="secondary" onClick={() => setLeitura((n) => n + 1)}>Tentar de novo</Button></Alert>
      )}
      {veCupons && <Tabs tabs={ABAS} value={aba} onChange={setAba} idBase={ID} aria-label="Caixa" />}
      <div className="pdvt-caixa__painel" {...(veCupons ? { id: idDoPainel(ID), role: "tabpanel", "aria-labelledby": abaDoPainel(ID, aba) } : {})}>
        {noCupons
          ? <CuponsDoDia diaDoTurno={diaDoTurno} podeReenviar={podeNoPdv(eu, "pdv-turno", "create")} podeCancelar={cancela} identificando={identificando}
              aoAbrirConta={podeNoPdv(eu, "pdv", "create") ? aoAbrirConta : undefined} />
          : caixas}
      </div>
    </div>
  );
}
