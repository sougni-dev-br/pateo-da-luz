// Sinal e parcelas: só registro. Nada daqui vira título no Financeiro, no Caixa ou no DRE.
import { Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  alterarParcela, cancelarParcela, estornarParcela, getParcelas, lancarParcela, pagarParcela,
  type FichaDoEvento, type Parcela, type ParcelasDoEvento as Dados,
} from "../../../api/reservationEvents";
import { useSession } from "../../../context/SessionContext";
import { Alert, Button, Money } from "../../../design-system";
import { hasPermission } from "../../../lib/permissions";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { useCarga } from "../useCarga";
import { useGravacao } from "../useGravacao";
import { useEsquecerFalha, type ControleDaSecao } from "./edicao";
import { nomeDaParcela } from "./formato";
import { FormularioDeBaixa, FormularioDeParcela } from "./FormularioDeParcela";
import { ListaDeParcelas, TotaisDasParcelas } from "./ListaDeParcelas";

type Props = { ficha: FichaDoEvento; controle: ControleDaSecao; onGravando: (gravando: boolean) => void; onGravou: () => void };

export function ParcelasDoEvento(props: Props) {
  return (
    <section className="rs-secao" aria-labelledby="ev-parcelas-titulo">
      {props.ficha.canSeeValues ? <Parcelas {...props} /> : (
        <>
          <h3 id="ev-parcelas-titulo">Sinal e parcelas</h3>
          <p className="rs-sub">Sinal e parcelas não exibidos: sem permissão para ver os valores de eventos.</p>
        </>
      )}
    </section>
  );
}

type Painel = { tipo: "nova" } | { tipo: "editar" | "baixa"; parcela: Parcela } | null;

function Parcelas({ ficha, controle, onGravando, onGravou }: Props) {
  const { user } = useSession();
  const id = ficha.reservation.id;
  const versao = ficha.event!.updatedAt;
  const carregar = useCallback((sinal: AbortSignal) => getParcelas(id, sinal), [id]);
  const carga = useCarga(carregar);
  // O total muda junto com o orçamento: evento em versão nova pede releitura (a lista continua na tela),
  // a menos que a própria gravação de parcela já tenha trazido essa versão.
  const { recarregar } = carga;
  const versaoLida = carga.dados?.eventUpdatedAt;
  const versaoVista = useRef(versao);
  useEffect(() => {
    if (versaoVista.current === versao) return;
    versaoVista.current = versao;
    if (versaoLida !== versao) recarregar();
  }, [versao, versaoLida, recarregar]);
  const [painel, setPainel] = useState<Painel>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  /** Qualquer recusa por conflito: os botões só aparecem quando a tela acha que pode, então ela está atrás. */
  const [conflito, setConflito] = useState(false);
  useEsquecerFalha(controle.outraAberta, setFalha);
  useEffect(() => {
    onGravando(gravando);
    return () => onGravando(false);
  }, [gravando, onGravando]);

  const aberto = ficha.event!.commercialStatus !== "PERDIDO" && !ficha.reservation.customer.anonymized;
  const pode = (acao: "create" | "edit" | "delete") => hasPermission(user, "reservation-events-values", acao);
  const fechar = () => {
    setPainel(null);
    setFalha(null);
    controle.onFechar();
  };
  const abrir = (novo: Painel) => {
    setPainel(novo);
    setAviso(null);
    setFalha(null);
    controle.onAbrir();
  };
  const executar = (acao: () => Promise<Dados>, texto: string) => {
    setConflito(false);
    return gravar(acao, (novas) => {
      carga.substituir(novas);
      fechar();
      setAviso(texto);
      onGravou();
    }, () => setConflito(true));
  };
  const confirmar = (pergunta: string, acao: () => Promise<Dados>, texto: string) => {
    if (window.confirm(pergunta)) void executar(acao, texto);
  };
  const carregarAtual = () => {
    fechar();
    carga.recarregar();
    controle.onRecarregar();
  };

  const dados = carga.dados;
  const travadas = gravando || carga.carregando || controle.bloqueada || controle.aberta;
  return (
    <>
      <div className="rs-secao-topo">
        <h3 id="ev-parcelas-titulo">Sinal e parcelas</h3>
        {dados && aberto && pode("create") && !painel && (
          <Button variant="secondary" size="sm" leadingIcon={<Plus size={16} aria-hidden="true" />} disabled={travadas} onClick={() => abrir({ tipo: "nova" })}>
            Lançar parcela
          </Button>
        )}
      </div>
      <p className="rs-sub">Só registro: nada daqui é lançado no Financeiro, no Caixa ou no DRE.</p>
      {aviso && <p className="rs-achado" role="status">{aviso}</p>}
      {carga.erro && <FalhaDeCarga mensagem={carga.erro} onTentar={carga.recarregar} />}
      {!dados && !carga.erro && <p className="rs-sub">Carregando…</p>}
      {dados && (
        <>
          <TotaisDasParcelas dados={dados} />
          {dados.items.length === 0
            ? <p className="rs-vazio">Nenhuma parcela lançada.</p>
            : (
              <ListaDeParcelas parcelas={dados.items} acoes={{
                travadas,
                baixar: aberto && pode("create") ? (p) => abrir({ tipo: "baixa", parcela: p }) : null,
                editar: aberto && pode("edit") ? (p) => abrir({ tipo: "editar", parcela: p }) : null,
                // Cancelar e estornar valem mesmo no evento perdido: é a hora de acertar o que foi devolvido.
                cancelar: pode("delete") ? (p) => confirmar(
                  `Cancelar ${nomeDaParcela(p.kind, p.sequence)}? Ela fica registrada como cancelada.`,
                  () => cancelarParcela(id, p.id, p.updatedAt), "Parcela cancelada.") : null,
                estornar: pode("delete") ? (p) => confirmar(
                  `Estornar o pagamento de ${nomeDaParcela(p.kind, p.sequence)}?`,
                  () => estornarParcela(id, p.id, p.updatedAt), "Pagamento estornado.") : null,
              }} />
            )}
          {painel && painel.tipo !== "baixa" && (
            <FormularioDeParcela key={painel.tipo === "editar" ? painel.parcela.id : "nova"} parcela={painel.tipo === "editar" ? painel.parcela : null}
              aceitaSinal={!dados.reservationDeposit} gravando={gravando || carga.carregando} onVoltar={fechar} onPendente={controle.onPendente}
              onSalvar={(campos) => void (painel.tipo === "editar"
                ? executar(() => alterarParcela(id, painel.parcela.id, { updatedAt: painel.parcela.updatedAt, ...campos }), "Parcela alterada.")
                : executar(() => lancarParcela(id, { eventUpdatedAt: dados.eventUpdatedAt, ...campos }), "Parcela lançada."))} />
          )}
          {painel?.tipo === "baixa" && (
            <>
              <p className="rs-sub">Baixa de {nomeDaParcela(painel.parcela.kind, painel.parcela.sequence)}: <Money value={painel.parcela.amount} /></p>
              <FormularioDeBaixa key={painel.parcela.id} formas={dados.paymentMethods} gravando={gravando} onVoltar={fechar} onPendente={controle.onPendente}
                onConfirmar={(campos) => void executar(() => pagarParcela(id, painel.parcela.id, { updatedAt: painel.parcela.updatedAt, ...campos }), "Baixa registrada.")} />
            </>
          )}
        </>
      )}
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
      {falha && conflito && <div className="rs-botoes"><Button variant="secondary" onClick={carregarAtual}>Carregar a versão atual</Button></div>}
    </>
  );
}
