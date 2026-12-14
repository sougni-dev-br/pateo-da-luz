import { Ban, ChefHat, CreditCard, FileText, Merge, Percent, Plus, Printer, Receipt, Repeat, UserRound, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { MODOS_PADRAO, EVENTO_IDENTIFICACAO_NECESSARIA, novoClientId, pdv, type Catalogo as CatalogoDados, type EstadoPdv, type ItemDoPedido, type Pedido, type ProdutoDoCatalogo, type TipoDeMotivo } from "../../api/pdv";
import { reais } from "../../lib/dinheiro";
import { Aviso, BarraTopo, Botao, Folha, useCelular } from "../../ui";
import { Catalogo } from "./Catalogo";
import { ContaDoPedido, quantidadeDoItem } from "./ContaDoPedido";
import { DialogosDaConta, type Dialogo } from "./DialogosDaConta";
import { Fechamento } from "./Fechamento";
import { useImpressaoDaPreConta } from "./ImpressaoPreConta";
import { usePreferencias } from "./MinhasPreferencias";
import { PosicoesDaMesa } from "./PosicoesDaMesa";
import { FichaDaMesa, fichaForaDaFaixa } from "./FichaDaMesa";
import { PessoasDaConta } from "./PessoasDaConta";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "./PinDeSupervisor";
import { Rascunho, valorDaLinha, type LinhaDoRascunho } from "./Rascunho";
import { tentar, useAcao } from "./useAcao";
import { useAoVivo } from "./useAoVivo";
import { AvisoDaProducao } from "./AvisoDaProducao";
import { ondeEsta } from "./ondeEsta";
import "./venda.css";

type Props = {
  pedidoId: string;
  configuracao: EstadoPdv["configuracao"];
  aoVoltar: () => void;
  aoTrocarDeConta: (pedidoId: string) => void;
  /** Quem está lançando, no aparelho pareado: o botão de trocar fica no topo da conta. */
  acoesDoTopo?: ReactNode;
  /** Quem está operando, no aparelho pareado: trocou a pessoa, valem as configurações dela. */
  operadorId?: string;
};

/** Teclas do PDV. As de função valem até dentro do campo de busca; as outras, só fora dos campos. Exportada para teste. */
export function acaoDaTecla(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">, digitando: boolean):
  "buscar" | "pre-conta" | "mesas" | "pagar" | "lancar" | "mais" | "menos" | "voltar" | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "F2") return "pre-conta";
  if (e.key === "F3") return "mesas";
  if (e.key === "F4") return "pagar";
  if (e.key === "F9") return "buscar";
  if (digitando) return null;
  if (e.key === "/") return "buscar";
  if (e.key === "Enter") return "lancar";
  if (e.key === "+") return "mais";
  if (e.key === "-") return "menos";
  if (e.key === "Escape") return "voltar";
  return null;
}

const AVISO_DO_RASCUNHO = "Há itens no rascunho: lance (Enter) ou tire os itens antes de voltar às mesas.";

// Botões e links também: Enter num botão focado é o clique dele, não "lançar".
const ehCampo = (alvo: EventTarget | null) => alvo instanceof HTMLElement
  && (alvo.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(alvo.tagName) || alvo.getAttribute("role") === "button");

/** Tecla nascida num diálogo (ou num elemento que o diálogo levou ao fechar) é do diálogo: Esc que fecha o PIN não sai da conta. */
export function teclaDeDialogo(alvo: EventTarget | null): boolean {
  if (!(alvo instanceof Element)) return false;
  return !alvo.isConnected || alvo.closest("[role='dialog']") !== null;
}

const ROTULO_DO_STATUS: Record<string, string> = { ABERTO: "Aberta", AGUARDANDO_NOTA: "Esperando a nota", DIVIDIDA: "Dividida", FECHADO: "Fechada", CANCELADO: "Cancelada" };

/** Por que a conta não aceita itens (só a aberta aceita). */
function motivoSemItens(status: string) {
  if (status === "AGUARDANDO_NOTA") return "Esta conta já foi paga e espera a nota fiscal: não aceita itens.";
  if (status === "DIVIDIDA") return "Esta conta está dividida: não aceita itens. Para mudar, desfaça a divisão no pagamento (antes de qualquer parte pagar).";
  return `Esta conta está ${status === "FECHADO" ? "fechada" : "cancelada"}: não aceita itens.`;
}

export function Lancamento({ pedidoId, configuracao, aoVoltar, aoTrocarDeConta, acoesDoTopo, operadorId }: Props) {
  const celular = useCelular();
  // A grade de nomes abre por cima da tela: a folha da conta sai da frente (o rascunho fica).
  useEffect(() => {
    const recolher = () => { setAbaMobile("produtos"); setSeguirComPessoas(null); };
    window.addEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, recolher);
    return () => window.removeEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, recolher);
  }, []);
  const [seguirComPessoas, setSeguirComPessoas] = useState<((conta: Pedido) => void) | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [catalogo, setCatalogo] = useState<CatalogoDados | null>(null);
  const [erroCatalogo, setErroCatalogo] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<LinhaDoRascunho[]>([]);
  const [painel, setPainel] = useState<"conta" | "pagar">("conta");
  const [abaMobile, setAbaMobile] = useState<"produtos" | "conta">("produtos");
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const [autorizacao, setAutorizacao] = useState<PedidoDeAutorizacao | null>(null);
  const buscaRef = useRef<HTMLInputElement>(null);
  const avisoRef = useRef<HTMLDivElement>(null);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const { imprimir, portal } = useImpressaoDaPreConta();
  const { prefs, recarregar: recarregarPreferencias, esquecer: esquecerPreferencias } = usePreferencias();
  // Lugar de quem está pedindo: vale para os próximos produtos tocados.
  const [posicao, setPosicao] = useState<number | null>(null);
  const [ficha, setFicha] = useState("");
  useEffect(() => { esquecerPreferencias(); setPosicao(null); setFicha(""); void recarregarPreferencias(); }, [operadorId, esquecerPreferencias, recarregarPreferencias]);
  // Resposta que chega depois de a tela ter saído desta conta não pode fechar a que está aberta.
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);
  const comPosicao = prefs.exibirPosicaoNaMesa && Boolean(pedido?.comanda.mesa);
  const posicaoDoProximo = comPosicao ? posicao : null;
  // A ficha só se anota quando a mesa paga; na conta da própria ficha o número já está no título.
  const modos = { ...MODOS_PADRAO, ...configuracao.modos };
  const comFicha = modos.fichaNaMesa === "IDENTIFICA" && Boolean(pedido?.comanda.mesa) && pedido?.comanda.cartao == null;
  const fichaDoProximo = comFicha && ficha ? Number(ficha) : null;
  const fichaRecusada = comFicha && fichaForaDaFaixa(ficha, modos.comandaDe, modos.comandaAte);

  // O aviso fica no topo da conta: com a página rolada (rascunho comprido), ele vem para a vista.
  const mostrarAviso = useCallback(() => avisoRef.current?.scrollIntoView?.({ block: "nearest" }), []);
  useEffect(() => { if (erro) mostrarAviso(); }, [erro, mostrarAviso]);
  // Rascunho esvaziado: o aviso de F3 já não vale.
  useEffect(() => { if (rascunho.length === 0) setErro((atual) => (atual === AVISO_DO_RASCUNHO ? null : atual)); }, [rascunho.length, setErro]);

  const carregar = useCallback(() => rodar(async () => setPedido(await pdv.pedido(pedidoId))), [pedidoId, rodar]);
  useEffect(() => { setPedido(null); setRascunho([]); setPosicao(null); setFicha(""); setPainel("conta"); void carregar(); }, [carregar]);
  // Ao vivo: outra pessoa mexeu nesta conta (lançou, pagou, transferiu). Relê calado; durante uma ação daqui, quem
  // atualiza é a resposta dela. O rascunho não é tocado.
  // Só vale a resposta da conta que está na tela e se nada foi gravado daqui enquanto ela vinha: uma leitura atrasada
  // nunca põe por cima o resultado de um lançamento (o que levaria a lançar de novo) nem a conta de antes de uma troca.
  const contaNaTela = useRef(pedidoId);
  contaNaTela.current = pedidoId;
  const gravacoes = useRef(0);
  useAoVivo(() => {
    if (ocupado) return;
    const conta = pedidoId;
    const desde = gravacoes.current;
    void pdv.pedido(conta).then((p) => {
      if (p.id === contaNaTela.current && gravacoes.current === desde) setPedido(p);
    }).catch(() => undefined);
  });
  // Conta paga esperando a nota (Reenviar) ou dividida (receber por parte): o que resta fazer está no painel de pagamento.
  const esperandoNota = pedido?.status === "AGUARDANDO_NOTA" || pedido?.status === "DIVIDIDA";
  useEffect(() => { if (esperandoNota) setPainel("pagar"); }, [esperandoNota]);
  useEffect(() => {
    let ativo = true;
    pdv.catalogo().then((c) => ativo && setCatalogo(c)).catch((e: Error) => ativo && setErroCatalogo(e.message));
    return () => { ativo = false; };
  }, []);

  const aberto = pedido?.status === "ABERTO";

  const escolher = useCallback((produto: ProdutoDoCatalogo, quantidade = 1) => {
    if (fichaRecusada) return setErro(`As fichas vão de ${modos.comandaDe} a ${modos.comandaAte}. Corrija a ficha antes de lançar.`);
    setRascunho((atual) => {
      const igual = atual.find((l) => l.produto.id === produto.id && l.modificadorIds.length === 0 && !l.observacao && l.posicao === posicaoDoProximo && l.ficha === fichaDoProximo && produto.tipo !== "PESO");
      if (igual) return atual.map((l) => (l === igual ? { ...l, clientId: novoClientId(), quantidade: Math.min(999, l.quantidade + quantidade) } : l));
      return [...atual, { chave: novoClientId(), clientId: novoClientId(), produto, quantidade: produto.tipo === "PESO" ? 0 : Math.min(999, quantidade), modificadorIds: [], observacao: "", posicao: posicaoDoProximo, ficha: fichaDoProximo }];
    });
    // O peso é digitado na conta: no celular ela fica recolhida, então abre.
    if (produto.tipo === "PESO") setAbaMobile("conta");
  }, [posicaoDoProximo, fichaDoProximo, fichaRecusada, modos.comandaDe, modos.comandaAte, setErro]);

  // "Permanecer na mesa" desligado: enviado o pedido de uma mesa ou comanda, volta ao mapa. O balcão ainda vai receber,
  // e comanda que não saiu segura a tela para o aviso ser visto.
  const voltarDepoisDeEnviar = useCallback((conta: Pedido) => {
    const deMesa = Boolean(conta.comanda.mesa) || conta.comanda.cartao != null;
    const naoSaiu = (conta.impressoesPendentes ?? []).some((i) => i.status === "FALHOU" || i.status === "SEM_IMPRESSORA");
    if (prefs.permanecerNaMesa || !deMesa || naoSaiu || !montado.current || conta.id !== contaNaTela.current) return false;
    aoVoltar();
    return true;
  }, [prefs.permanecerNaMesa, aoVoltar]);

  const lancar = useCallback(async () => {
    if (!pedido || rascunho.length === 0 || ocupado) return;
    if (rascunho.some((l) => !(l.quantidade > 0))) return setErro("Informe o peso dos itens vendidos por quilo.");
    const itens = rascunho.map((l) => ({
      clientId: l.clientId, produtoId: l.produto.id, modificadorIds: l.modificadorIds,
      quantidade: l.produto.tipo === "PESO" ? l.quantidade.toFixed(3) : String(l.quantidade),
      observacao: l.observacao.trim() || undefined,
      ...(l.posicao ? { posicao: l.posicao } : {}),
      ...(l.ficha ? { ficha: l.ficha } : {}),
    }));
    const atualizado = await rodar(() => pdv.lancar(pedido.id, itens));
    if (atualizado) {
      setPedido(atualizado); setRascunho([]); setPosicao(null); setFicha(""); setAbaMobile("produtos");
      if (!voltarDepoisDeEnviar(atualizado)) buscaRef.current?.focus();
      return;
    }
    // Falhou: a gravação pode ter chegado ao servidor. Relê a conta para o operador ver o que entrou;
    // reenviar o rascunho igual não duplica (mesmo clientId), e mudar a linha gera um clientId novo.
    // A recusa pode ser um produto que esgotou agora: o cardápio é relido.
    void pdv.catalogo().then(setCatalogo).catch(() => undefined);
    void pdv.pedido(pedido.id).then(setPedido).catch(() => undefined);
  }, [pedido, rascunho, ocupado, rodar, setErro, voltarDepoisDeEnviar]);

  // A comanda foi juntada em outra: o pedido daqui foi cancelado, segue para o destino.
  const atualizar = useCallback((proximo: Pedido) => {
    gravacoes.current += 1;
    if (proximo.id !== pedidoId) aoTrocarDeConta(proximo.id);
    else setPedido(proximo);
  }, [pedidoId, aoTrocarDeConta]);

  // Pessoas (os clientes dos relatórios): perguntadas quando a conta é pedida. Balcão já vem informado.
  const naoSabe = useRef<string | null>(null);
  const comPessoas = useCallback((seguir: (conta: Pedido) => void) => {
    if (!pedido) return;
    const perguntar = pedido.status === "ABERTO" && pedido.comanda.pessoasInformadas === false && naoSabe.current !== pedido.comanda.id;
    if (perguntar) setSeguirComPessoas(() => seguir);
    else seguir(pedido);
  }, [pedido]);
  const responderPessoas = async (pessoas: number | null) => {
    const seguir = seguirComPessoas;
    setSeguirComPessoas(null);
    if (!pedido || !seguir) return;
    if (pessoas === null) {
      naoSabe.current = pedido.comanda.id;
      seguir(pedido);
      return;
    }
    const informada = await rodar(() => pdv.pessoas(pedido.comanda.id, pessoas));
    if (informada) { atualizar(informada); seguir(informada); }
  };

  const preConta = useCallback(() => comPessoas((atual) => {
    void rodar(() => pdv.preConta(atual.id, atual.comanda.pessoas)).then((conta) => { if (conta) imprimir(conta); });
  }), [comPessoas, rodar, imprimir]);
  const pedirAConta = () => comPessoas((atual) => void rodar(async () => setPedido(await pdv.pedirConta(atual.comanda.id))));
  const irParaOPagamento = useCallback(() => comPessoas(() => { setPainel("pagar"); setAbaMobile("conta"); }), [comPessoas]);

  const ultimoDoRascunho = (delta: number) => setRascunho((atual) => {
    const ultimo = atual[atual.length - 1];
    if (!ultimo || ultimo.produto.tipo === "PESO") return atual;
    const quantidade = ultimo.quantidade + delta;
    return quantidade < 1 ? atual.slice(0, -1) : [...atual.slice(0, -1), { ...ultimo, clientId: novoClientId(), quantidade: Math.min(999, quantidade) }];
  });

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (dialogo || autorizacao || document.querySelector("[role='dialog']") || teclaDeDialogo(e.target)) return;
      const acao = acaoDaTecla(e, ehCampo(e.target));
      if (!acao) return;
      e.preventDefault();
      if (acao === "buscar") { setAbaMobile("produtos"); buscaRef.current?.focus(); buscaRef.current?.select(); }
      // F3 é a saída rápida para o mapa; com itens no rascunho ela avisa em vez de largar o que foi digitado.
      // Com ação em andamento (pré-conta imprimindo, lançamento) não sai; no pagamento, volta à conta como o Esc.
      else if (acao === "mesas") {
        if (ocupado) return;
        if (painel === "pagar") setPainel("conta");
        else if (rascunho.length === 0) aoVoltar();
        else if (erro === AVISO_DO_RASCUNHO) mostrarAviso();
        else setErro(AVISO_DO_RASCUNHO);
      }
      else if (acao === "pre-conta") preConta();
      else if (acao === "pagar" && aberto) irParaOPagamento();
      else if (acao === "lancar") void lancar();
      else if (acao === "mais") ultimoDoRascunho(1);
      else if (acao === "menos") ultimoDoRascunho(-1);
      else if (acao === "voltar") { if (painel === "pagar") setPainel("conta"); else if (rascunho.length === 0) aoVoltar(); }
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [dialogo, autorizacao, preConta, irParaOPagamento, lancar, aberto, painel, rascunho.length, aoVoltar, setErro, ocupado, erro, mostrarAviso]);

  if (!pedido) {
    return erro
      ? (
        <div className="sh sh-venda">
          <Aviso tom="erro" titulo={erro} />
          <Botao variante="secundario" onClick={aoVoltar}>Voltar</Botao>
        </div>
      )
      : <p className="sh sh-venda sh-carregando">Carregando a conta…</p>;
  }

  const titulo = ondeEsta({ mesa: pedido.comanda.mesa?.numero ?? null, cartao: pedido.comanda.cartao, numero: pedido.comanda.numero });
  const naoEnviados = pedido.itens.filter((i) => i.status === "ATIVO" && !i.enviadoProducaoEm).map((i) => i.id);
  const temPagamento = pedido.pagamentos.some((p) => p.status === "APROVADO");

  const motivosDe = (tipo: TipoDeMotivo) => (catalogo?.motivos ?? []).filter((m) => m.tipo === tipo);
  // Voltar a cobrar é direto; dar a cortesia pede o motivo (e a senha, acima do limite).
  const alternarCortesia = (item: ItemDoPedido) => {
    if (item.cortesia) return void rodar(async () => atualizar(await pdv.cortesia(novoClientId(), item.id, false)));
    setDialogo({ tipo: "cortesia", itemId: item.id, descricao: `${quantidadeDoItem(item)} ${item.descricao}`, valor: item.valorBruto });
  };
  // Cada ação com PIN leva o clientId gerado quando o diálogo abre: errar o PIN e tentar de novo reusa o mesmo.
  const cancelarItem = (item: ItemDoPedido, clientId = novoClientId()) => setAutorizacao({
    titulo: item.enviadoProducaoEm ? "Cancelar item já enviado (perda)" : "Cancelar item",
    resumo: `${quantidadeDoItem(item)} ${item.descricao} · ${reais(item.valorBruto)}`,
    pedeMotivo: true,
    motivos: motivosDe("CANCELAMENTO"),
    executar: (a, motivo, motivoId) => tentar(async () => atualizar(await pdv.cancelarItem(clientId, item.id, motivo, a, ...(motivoId ? [motivoId] : [])))),
  });
  const cancelarConta = (clientId = novoClientId()) => setAutorizacao({
    titulo: "Cancelar a conta inteira",
    resumo: `${titulo} · ${reais(pedido.totais.total)}. Itens enviados à cozinha viram perda.`,
    pedeMotivo: true,
    motivos: motivosDe("CANCELAMENTO"),
    executar: (a, motivo, motivoId) => tentar(async () => { await pdv.cancelar(clientId, pedido.id, motivo, a, ...(motivoId ? [motivoId] : [])); aoVoltar(); }),
  });
  const alternarTaxa = (clientId = novoClientId()) => {
    if (pedido.taxaServicoRemovida) {
      void rodar(async () => atualizar(await pdv.taxa(clientId, pedido.id, false, "taxa de serviço reaplicada")));
      return;
    }
    setAutorizacao({
      titulo: "Remover a taxa de serviço",
      resumo: `Serviço de ${reais(pedido.totais.taxaServico)} sai da conta.`,
      pedeMotivo: true,
      executar: (a, motivo) => tentar(async () => atualizar(await pdv.taxa(clientId, pedido.id, true, motivo, a))),
    });
  };
  const mudarPessoas = (delta: number) => {
    const pessoas = Math.min(99, Math.max(1, pedido.comanda.pessoas + delta));
    if (pessoas !== pedido.comanda.pessoas) void rodar(async () => atualizar(await pdv.pessoas(pedido.comanda.id, pessoas)));
  };

  const status = `${ROTULO_DO_STATUS[pedido.status] ?? pedido.status}${pedido.status === "ABERTO" && pedido.comanda.status === "CONTA_PEDIDA" ? " · conta pedida" : ""}`;
  const itensAtivos = pedido.itens.filter((item) => item.status === "ATIVO").length;
  const novos = rascunho.reduce((s, l) => s + valorDaLinha(l, catalogo?.modificadores ?? []), 0);
  // No celular a conta é uma folha; o pagamento ocupa a tela.
  const contaEmFolha = celular && painel === "conta";

  const conta = (
    <>
      <div className="sh-conta__cabecalho">
        <p><strong>{itensAtivos} {itensAtivos === 1 ? "item" : "itens"} na conta</strong></p>
        <div className="pdv-contador pdv-contador-pequeno" role="group" aria-label="Pessoas na mesa">
          <Users size={18} aria-hidden />
          <button type="button" aria-label="Menos uma pessoa" onClick={() => mudarPessoas(-1)} disabled={!aberto || ocupado}>−</button>
          <output aria-live="polite">{pedido.comanda.pessoas}</output>
          <button type="button" aria-label="Mais uma pessoa" onClick={() => mudarPessoas(1)} disabled={!aberto || ocupado}>+</button>
        </div>
      </div>
      <div className="pdv-conta-abas" role="tablist" aria-label="Conta ou pagamento">
        <button type="button" role="tab" aria-selected={painel === "conta"} onClick={() => setPainel("conta")}><Receipt size={18} aria-hidden /> Conta</button>
        <button type="button" role="tab" aria-selected={painel === "pagar"} onClick={irParaOPagamento} disabled={pedido.status === "CANCELADO"}><CreditCard size={18} aria-hidden /> Pagar (F4)</button>
      </div>

      {painel === "conta" ? (
        <>
          {aberto && (
            <Rascunho linhas={rascunho} modificadores={catalogo?.modificadores ?? []} enviando={ocupado}
              aoMudar={(id, mudanca) => setRascunho((atual) => atual.map((l) => (l.chave === id ? { ...l, ...mudanca, clientId: novoClientId() } : l)))}
              aoRemover={(id) => setRascunho((atual) => atual.filter((l) => l.chave !== id))}
              aoLancar={() => void lancar()} />
          )}
          <ContaDoPedido pedido={pedido} editavel={Boolean(aberto)}
            aoCancelarItem={cancelarItem}
            aoCortesia={alternarCortesia}
            aoTransferirItem={(item) => setDialogo({ tipo: "item", itemId: item.id, descricao: `${quantidadeDoItem(item)} ${item.descricao}` })}
            aoObservar={(item) => setDialogo({ tipo: "observacao", itemId: item.id, descricao: item.descricao, atual: item.observacao ?? "" })} />
          {aberto && (
            <div className="pdv-acoes-conta">
              <Botao variante="secundario" icone={<ChefHat size={18} aria-hidden />} disabled={ocupado || naoEnviados.length === 0}
                onClick={() => void rodar(async () => { const enviado = await pdv.enviar(pedido.id, naoEnviados); setPedido(enviado); voltarDepoisDeEnviar(enviado); })}>
                Enviar para produção{naoEnviados.length ? ` (${naoEnviados.length})` : ""}
              </Botao>
              <Botao variante="secundario" icone={<Printer size={18} aria-hidden />} onClick={preConta} disabled={ocupado}>Pré-conta (F2)</Botao>
              <Botao variante="secundario" icone={<FileText size={18} aria-hidden />} disabled={ocupado || pedido.comanda.status === "CONTA_PEDIDA"}
                onClick={pedirAConta}>Pedir a conta</Botao>
              <details className="sh-mais">
                <summary>Mais ações</summary>
                <div>
                  <Botao variante="secundario" icone={<Percent size={18} aria-hidden />} onClick={() => setDialogo({ tipo: "desconto" })}>Desconto</Botao>
                  <Botao variante="secundario" icone={<Plus size={18} aria-hidden />} onClick={() => setDialogo({ tipo: "acrescimo" })}>Acréscimo</Botao>
                  <Botao variante="secundario" onClick={() => alternarTaxa()} disabled={ocupado}>{pedido.taxaServicoRemovida ? "Reaplicar serviço" : "Remover serviço"}</Botao>
                  <Botao variante="secundario" icone={<UserRound size={18} aria-hidden />} onClick={() => setDialogo({ tipo: "consumidor" })}>
                    {pedido.consumidorFinal ? `${pedido.consumidorTipo} final ${pedido.consumidorFinal}` : "CPF/CNPJ"}
                  </Botao>
                  {(pedido.comanda.mesa || (pedido.comanda.cartao != null && modos.fichaNaMesa === "CONTA_PROPRIA")) && modos.usaMesas && <Botao variante="secundario" icone={<Repeat size={18} aria-hidden />} onClick={() => setDialogo({ tipo: "mesa" })}>Mudar de mesa</Botao>}
                  <Botao variante="secundario" icone={<Merge size={18} aria-hidden />} onClick={() => setDialogo({ tipo: "juntar" })} disabled={temPagamento}>Juntar contas</Botao>
                  <Botao variante="perigo" icone={<Ban size={18} aria-hidden />} onClick={() => cancelarConta()} disabled={temPagamento}
                    title={temPagamento ? "Estorne os pagamentos antes de cancelar" : undefined}>Cancelar conta</Botao>
                </div>
              </details>
            </div>
          )}
        </>
      ) : (
        <Fechamento pedido={pedido} credenciadoras={catalogo?.credenciadoras ?? []} maquininhas={catalogo?.maquininhas ?? []} aoAtualizar={atualizar} pedirAutorizacao={setAutorizacao} aoFechar={aoVoltar} />
      )}
    </>
  );

  return (
    <div className="sh sh-venda pdv-lancamento">
      <BarraTopo
        titulo={titulo} subtitulo={`${status} · ${pedido.comanda.pessoas} ${pedido.comanda.pessoas === 1 ? "pessoa" : "pessoas"}`}
        aoVoltar={aoVoltar} atalhoVoltar="F3" textoVoltar={<>{configuracao.modos?.usaMesas === false ? "Contas" : "Mesas"} <span aria-hidden>(F3)</span></>}
        acoes={acoesDoTopo}
      />

      {erro && <div ref={avisoRef}><Aviso tom="erro" titulo={erro} /></div>}
      {pedido.refazDe && aberto && (
        <Aviso titulo={pedido.refazDe.cupom ? `Conta refeita do cupom ${pedido.refazDe.cupom}` : "Conta refeita de um cupom cancelado"}>
          Acerte o que estava errado e lance os pagamentos de novo, no mesmo caixa que recebeu. O que já foi para a produção não vai de novo.
        </Aviso>
      )}
      <AvisoDaProducao pedido={pedido} aoAtualizar={atualizar} />

      <div className={`pdv-lancamento-corpo${painel === "pagar" ? " sh-pagando" : ""}`}>
        {/* Conta à esquerda e produtos à direita, como no caixa que a equipe já usa. */}
        {!contaEmFolha && <div className="pdv-coluna-conta">{conta}</div>}
        {(!celular || painel === "conta") && (
          <div className="pdv-coluna-produtos">
            {aberto && comPosicao && <PosicoesDaMesa pessoas={pedido.comanda.pessoas} escolhida={posicao} aoEscolher={setPosicao} />}
            {aberto && comFicha && <FichaDaMesa valor={ficha} de={modos.comandaDe} ate={modos.comandaAte} aoMudar={setFicha} />}
            {aberto ? (
              <Catalogo ref={buscaRef} catalogo={catalogo} erro={erroCatalogo} desabilitado={ocupado} aoEscolher={escolher} aoEnterVazio={() => void lancar()}
                aoMarcarEsgotado={catalogo?.podeEsgotar ? (p, esgotado) => void rodar(async () => { await pdv.esgotado(p.id, esgotado); setCatalogo(await pdv.catalogo()); }) : undefined} />
            ) : <Aviso tom="aviso" titulo={motivoSemItens(pedido.status)} />}
          </div>
        )}
      </div>

      {contaEmFolha && (
        <>
          <div className="sh-barra-conta">
            <p>
              <span>{itensAtivos} {itensAtivos === 1 ? "item" : "itens"} na conta{rascunho.length ? ` · ${rascunho.length} a lançar` : ""}</span>
              <strong className="sh-num">{reais(pedido.totais.total)}{novos ? ` + ${reais(novos)}` : ""}</strong>
            </p>
            <Botao tamanho="g" onClick={() => setAbaMobile("conta")}>Ver conta</Botao>
          </div>
          <Folha aberta={abaMobile === "conta"} aoFechar={() => setAbaMobile("produtos")} titulo={`Conta · ${titulo}`}>
            <div className="sh-venda sh-conta">
              {erro && <Aviso tom="erro" titulo={erro} />}
              {conta}
            </div>
          </Folha>
        </>
      )}

      <DialogosDaConta motivos={catalogo?.motivos} dialogo={dialogo} configuracao={configuracao} pedido={pedido} aoFechar={() => setDialogo(null)} aoAtualizar={atualizar} pedirAutorizacao={setAutorizacao} />
      <PinDeSupervisor pedido={autorizacao} aoFechar={() => setAutorizacao(null)} />
      <PessoasDaConta aberta={seguirComPessoas !== null}
        aoResponder={(pessoas) => void responderPessoas(pessoas)} aoFechar={() => setSeguirComPessoas(null)} />
      {portal}
    </div>
  );
}
