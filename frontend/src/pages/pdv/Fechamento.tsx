import { Banknote, CheckCircle2, CreditCard, Ellipsis, Printer, QrCode, RefreshCw, ShoppingBasket, Split, Undo2, UtensilsCrossed, WalletCards } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { FORMAS, ROTULO_FORMA, novoClientId, pdv, type CredenciadoraDoCatalogo, type MaquininhaDoCatalogo, type Forma, type NotaDaConta, type NovoPagamento, type Pedido } from "../../api/pdv";
import { BANDEIRAS } from "../../api/pdvFiscal";
import { Select, TextField } from "../../design-system";
import { centavos, dividirIgual, emTexto, ratear, reais, situacaoDoPagamento } from "../../lib/dinheiro";
import { Aviso, Botao, Campo, FormaPagamentoTile } from "../../ui";
import { ContaDividida } from "./ContaDividida";
import { CamposDaMaquininha, useMaquininha } from "./Maquininha";
import { useImpressaoDoDanfe } from "./ImpressaoDanfe";
import type { PedidoDeAutorizacao } from "./PinDeSupervisor";
import { TecladoNumerico, teclarNoTexto } from "./TecladoNumerico";
import { tentar, useAcao } from "./useAcao";

type Modo = "valor" | "pessoas" | "itens";

/** Parte de cada item no total da conta (com serviço, desconto e acréscimo), para dividir por item. */
export function partesPorItem(pedido: Pedido): Map<string, number> {
  const ativos = pedido.itens.filter((i) => i.status === "ATIVO");
  const brutos = ativos.map((i) => centavos(i.valorBruto));
  const cortesia = centavos(pedido.totais.cortesia ?? "0");
  let partes = ratear(centavos(pedido.totais.total), brutos);
  if (cortesia > 0) {
    // Quem ganhou a cortesia não paga o item nem os 10% dele: só a parte no acréscimo (como na nota).
    const pagos = ativos.map((item, i) => (item.cortesia ? 0 : brutos[i]));
    const descontos = ratear(centavos(pedido.totais.desconto) - cortesia, pagos);
    const acrescimos = ratear(centavos(pedido.totais.acrescimo), brutos);
    const taxas = ratear(centavos(pedido.totais.taxaServico), pagos);
    partes = ativos.map((item, i) => (item.cortesia ? 0 : brutos[i] - descontos[i]) + acrescimos[i] + taxas[i]);
  }
  return new Map(ativos.map((item, indice) => [item.id, partes[indice]]));
}

/**
 * Conta dividida (por pessoa ou por item): quem paga em dinheiro entrega mais que a sua parte e leva o troco
 * na hora. Registra-se só a parte; o excesso não pode abater a parte dos outros.
 */
export function pagamentoDaParte(modo: Modo, forma: Forma, entregue: number, parte: number) {
  if (modo !== "valor" && forma === "DINHEIRO" && parte > 0 && entregue > parte) return { registrar: parte, trocoDaParte: entregue - parte };
  return { registrar: entregue, trocoDaParte: 0 };
}

/** Prévia do que vai acontecer ao registrar este pagamento: troco só em dinheiro. */
export function previaDoPagamento(restante: number, forma: Forma, valor: number) {
  return situacaoDoPagamento(restante, [{ forma, valor: emTexto(valor) }]);
}

export const COM_CARTAO = new Set<Forma>(["CREDITO", "DEBITO"]);

/** Cédulas que o atendente toca para preencher o valor entregue em dinheiro (só preenchem o campo). */
export const CEDULAS_RAPIDAS = [50, 100, 200] as const;
/** Em dinheiro, acima deste múltiplo do que falta, o PDV avisa (sem travar) que pode ter sobrado um zero. */
export const FATOR_VALOR_ALTO = 3;
/** `entregue` e `referencia` em centavos. Só avisa: o registro nunca fica bloqueado por isso. */
export const valorAlto = (entregue: number, referencia: number): boolean =>
  !Number.isNaN(entregue) && referencia > 0 && entregue > referencia * FATOR_VALOR_ALTO;
/** A conta dividida tem de 2 a 20 partes (uma NFC-e por parte). */
export const PARTES_MIN = 2;
export const PARTES_MAX = 20;

/** A conta fecha com o cupom impresso quando a nota foi autorizada ou saiu em contingência (D-F2-11). */
export const temCupom = (nota: NotaDaConta | null | undefined): nota is NotaDaConta =>
  nota?.estado === "AUTORIZADA" || nota?.estado === "CONTINGENCIA_PENDENTE";

export const tomDaNota = (nota: NotaDaConta) => (nota.estado === "CONTINGENCIA_PENDENTE" ? "warning" : "success");

/** A linha da conta (ou da parte) fechada com o cupom. */
export function textoDaNota(nota: NotaDaConta): string {
  const homologacao = nota.ambiente === "HOMOLOGACAO" ? " em homologação, sem valor fiscal" : "";
  if (nota.estado === "CONTINGENCIA_PENDENTE") {
    return `NFC-e nº ${nota.numero} (série ${nota.serie}) emitida em contingência${homologacao}: a SEFAZ não respondeu, e o PDV a transmite sozinho quando ela voltar.`;
  }
  return `NFC-e nº ${nota.numero} (série ${nota.serie}) autorizada${homologacao}.`;
}

/** O que dizer da nota de uma conta paga que ainda não fechou (a SEFAZ não autorizou ou não respondeu). */
export function situacaoDaNota(pedido: Pedido): { tom: "warning" | "error"; texto: string; podeReenviar: boolean } {
  return situacaoDaNotaFiscal(pedido.nota);
}

/** O mesmo, para a nota da conta ou de uma parte da conta dividida. */
export function situacaoDaNotaFiscal(nota: NotaDaConta | null): { tom: "warning" | "error"; texto: string; podeReenviar: boolean } {
  if (!nota || nota.estado === "ENVIADA") {
    return { tom: "warning", texto: "A nota fiscal foi enviada e a SEFAZ ainda não respondeu. Tente de novo em instantes: o sistema consulta antes de reenviar.", podeReenviar: true };
  }
  if (nota.estado === "DENEGADA") {
    return { tom: "error", texto: `A SEFAZ denegou o uso desta nota${nota.xMotivo ? ` (${nota.xMotivo})` : ""}. Fale com o contador antes de emitir de novo.`, podeReenviar: false };
  }
  if (nota.estado === "REJEITADA") {
    return { tom: "error", texto: `A SEFAZ recusou a nota${nota.cStat ? ` (${nota.cStat})` : ""}: ${nota.xMotivo ?? "sem motivo informado"}. Corrija o cadastro e reenvie: o número da nota se mantém.`, podeReenviar: true };
  }
  if (nota.estado === "CANCELADA") {
    return { tom: "error", texto: "A nota desta conta consta como cancelada na SEFAZ. Reenvie para emitir outra, com número novo, e avise o contador.", podeReenviar: true };
  }
  if (nota.estado === "CONTINGENCIA_PENDENTE") {
    return { tom: "warning", texto: "A nota saiu em contingência e ainda vai ser transmitida à SEFAZ. Não é preciso reenviar.", podeReenviar: false };
  }
  return { tom: "warning", texto: "A nota não chegou à SEFAZ a tempo e foi descartada. Reenvie para gerar outra com o mesmo número.", podeReenviar: true };
}

/**
 * O que vai para a nota além da forma e do valor: no cartão, bandeira e credenciadora (sem escolha, o servidor usa
 * a padrão); na forma "outro", a descrição. Devolve o erro quando falta algo obrigatório.
 */
export function detalhesDoPagamento(forma: Forma, bandeira: string, credenciadoraId: string, descricao: string):
  { erro: string } | Pick<NovoPagamento, "bandeiraCodigo" | "credenciadoraId" | "descricaoOutro"> {
  if (COM_CARTAO.has(forma)) return { bandeiraCodigo: bandeira || undefined, credenciadoraId: credenciadoraId || undefined };
  if (forma === "OUTRO") {
    const texto = descricao.trim();
    return texto.length >= 2 ? { descricaoOutro: texto } : { erro: "Descreva a forma de pagamento (vai na nota fiscal)." };
  }
  return {};
}

type CamposDaFormaProps = {
  forma: Forma; aoForma: (f: Forma) => void; credenciadoras: CredenciadoraDoCatalogo[];
  bandeira: string; aoBandeira: (v: string) => void; credenciadoraId: string; aoCredenciadora: (v: string) => void;
  descricaoOutro: string; aoDescricao: (v: string) => void;
};

const ICONE_DA_FORMA: Record<Forma, ReactNode> = {
  DINHEIRO: <Banknote size={22} aria-hidden />, CREDITO: <CreditCard size={22} aria-hidden />, DEBITO: <WalletCards size={22} aria-hidden />,
  PIX_ESTATICO: <QrCode size={22} aria-hidden />, VALE_REFEICAO: <UtensilsCrossed size={22} aria-hidden />,
  VALE_ALIMENTACAO: <ShoppingBasket size={22} aria-hidden />, OUTRO: <Ellipsis size={22} aria-hidden />,
};

/** Forma de pagamento e o que a nota pede dela (bandeira e maquininha no cartão; descrição na forma "outro"). */
export function CamposDaForma({ forma, aoForma, credenciadoras, bandeira, aoBandeira, credenciadoraId, aoCredenciadora, descricaoOutro, aoDescricao }: CamposDaFormaProps) {
  const padrao = credenciadoras.find((c) => c.padrao);
  return (
    <>
      <fieldset className="pdv-formas">
        <legend>Forma de pagamento</legend>
        {FORMAS.map((f) => (
          <FormaPagamentoTile key={f} rotulo={ROTULO_FORMA[f]} icone={ICONE_DA_FORMA[f]} selecionada={forma === f} aoEscolher={() => aoForma(f)} />
        ))}
      </fieldset>
      {COM_CARTAO.has(forma) && (
        <details className="pdv-detalhes">
          <summary>Bandeira e maquininha <small className="pdv-muted">(opcional: vale a padrão)</small></summary>
          <div className="pdv-linha-campos">
            <Select label="Bandeira" value={bandeira} onChange={(e) => aoBandeira(e.target.value)}
              options={[{ value: "", label: "Não informar" }, ...BANDEIRAS.map(([codigo, rotulo]) => ({ value: codigo, label: rotulo }))]} />
            {credenciadoras.length > 0 && (
              <Select label="Maquininha (credenciadora)" value={credenciadoraId} onChange={(e) => aoCredenciadora(e.target.value)}
                options={[{ value: "", label: `Padrão${padrao ? ` (${padrao.nome})` : ""}` }, ...credenciadoras.map((c) => ({ value: c.id, label: c.nome }))]} />
            )}
          </div>
        </details>
      )}
      {forma === "OUTRO" && (
        <TextField label="Qual forma de pagamento?" value={descricaoOutro} maxLength={60} placeholder="Ex.: transferência bancária"
          onChange={(e) => aoDescricao(e.target.value)} hint="Obrigatório: vai na nota fiscal como a descrição do pagamento." />
      )}
    </>
  );
}

/** "Sem cupom": a nota é emitida e transmitida do mesmo jeito; só a impressão automática do cupom não acontece. */
export function SemCupom({ marcado, aoMudar }: { marcado: boolean; aoMudar: (v: boolean) => void }) {
  return (
    <label className="pdv-sem-cupom">
      <input type="checkbox" checked={marcado} onChange={(e) => aoMudar(e.target.checked)} />
      <span>Sem cupom <small className="pdv-muted">(o cliente não quer o papel; a nota é emitida e fica para imprimir depois)</small></span>
    </label>
  );
}

type Props = {
  pedido: Pedido;
  credenciadoras?: CredenciadoraDoCatalogo[];
  maquininhas?: MaquininhaDoCatalogo[];
  aoAtualizar: (pedido: Pedido) => void;
  aoFechar: () => void;
  pedirAutorizacao: (pedido: PedidoDeAutorizacao) => void;
};

export function Fechamento(props: Props) {
  // Conta dividida: cada parte tem o seu cartão (pagamento, CPF, fechamento e nota próprios).
  if (props.pedido.divisao) return <ContaDividida {...props} />;
  return <FechamentoDaConta {...props} />;
}

function FechamentoDaConta({ pedido, credenciadoras = [], maquininhas = [], aoAtualizar, aoFechar, pedirAutorizacao }: Props) {
  const restante = centavos(pedido.situacao.restante);
  const [modo, setModo] = useState<Modo>("valor");
  const [pessoas, setPessoas] = useState(Math.max(1, pedido.comanda.pessoas));
  const [itensEscolhidos, setItensEscolhidos] = useState<string[]>([]);
  const [forma, setForma] = useState<Forma>("DINHEIRO");
  const [valorTexto, setValorTexto] = useState("");
  const [pagador, setPagador] = useState("");
  const [bandeira, setBandeira] = useState("");
  const [credenciadoraId, setCredenciadoraId] = useState("");
  const [descricaoOutro, setDescricaoOutro] = useState("");
  const maquina = useMaquininha(maquininhas);
  // Um clientId por tentativa: reenviar o mesmo pagamento (rede caiu) não cobra duas vezes.
  const [clientId, setClientId] = useState(novoClientId);
  const [clientIdDoFechamento] = useState(novoClientId);
  const [clientIdDaDivisao] = useState(novoClientId);
  const [partesDaDivisao, setPartesDaDivisao] = useState(() => Math.min(PARTES_MAX, Math.max(PARTES_MIN, pedido.comanda.pessoas)));
  const [semCupom, setSemCupom] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const { imprimir, portal } = useImpressaoDoDanfe();

  const partes = useMemo(() => partesPorItem(pedido), [pedido]);
  const ativos = pedido.itens.filter((i) => i.status === "ATIVO");
  const aprovados = pedido.pagamentos.filter((p) => p.status === "APROVADO");

  const sugerido = (() => {
    if (modo === "pessoas") return dividirIgual(restante, Math.max(1, pessoas))[0] ?? 0;
    if (modo === "itens") return Math.min(restante, itensEscolhidos.reduce((s, id) => s + (partes.get(id) ?? 0), 0));
    return restante;
  })();
  const entregue = valorTexto.trim() ? centavos(valorTexto) : sugerido;
  const { registrar: valor, trocoDaParte } = Number.isNaN(entregue) ? { registrar: entregue, trocoDaParte: 0 } : pagamentoDaParte(modo, forma, entregue, sugerido);
  const previa = Number.isNaN(valor) ? null : previaDoPagamento(restante, forma, valor);
  const trocoAgora = trocoDaParte + (previa && !previa.erro ? previa.troco : 0);
  const avisoDeValorAlto = forma === "DINHEIRO" && valorAlto(entregue, sugerido);
  const descontoDaConta = centavos(pedido.totais.desconto);

  async function pagar() {
    if (Number.isNaN(valor) || valor <= 0) return setErro("Informe um valor maior que zero, por exemplo 50,00.");
    if (previa?.erro) return setErro(previa.erro);
    const detalhes = detalhesDoPagamento(forma, bandeira, credenciadoraId, descricaoOutro);
    if ("erro" in detalhes) return setErro(detalhes.erro);
    const aparelho = maquina.detalhes(forma);
    if ("erro" in aparelho) return setErro(aparelho.erro);
    const atualizado = await rodar(() => pdv.pagar(pedido.id, { clientId, forma, valor: emTexto(valor), pagadorRotulo: pagador.trim() || undefined, ...detalhes, ...aparelho }));
    if (!atualizado) return;
    aoAtualizar(atualizado);
    setClientId(novoClientId());
    // Quem pagou sai da divisão: o próximo divide o que falta pelos que restam.
    if (modo === "pessoas") setPessoas((p) => Math.max(1, p - 1));
    setValorTexto("");
    setPagador("");
    setBandeira("");
    setDescricaoOutro("");
    maquina.limpar();
    setItensEscolhidos([]);
  }

  // Com NFC-e, a conta só fecha com a nota autorizada: aí fica na tela para imprimir o cupom fiscal.
  async function fechar() {
    const fechado = await rodar(() => pdv.fechar(clientIdDoFechamento, pedido.id));
    if (!fechado) return;
    aoAtualizar(fechado);
    if (fechado.status === "FECHADO" && !fechado.nota) aoFechar();
    else if (fechado.status === "FECHADO" && temCupom(fechado.nota) && !semCupom) await imprimirCupom(fechado.id);
  }

  async function dividir() {
    const dividido = await rodar(() => pdv.dividir(clientIdDaDivisao, pedido.id, partesDaDivisao));
    if (dividido) aoAtualizar(dividido);
  }

  async function reenviar() {
    const atualizado = await rodar(() => pdv.reenviarNota(pedido.id));
    if (atualizado) aoAtualizar(atualizado);
  }

  async function imprimirCupom(pedidoId = pedido.id) {
    const danfe = await rodar(() => pdv.danfe(pedidoId));
    if (danfe) imprimir(danfe);
  }

  const notaPendente = pedido.status === "AGUARDANDO_NOTA" ? situacaoDaNota(pedido) : null;
  const notaAutorizada = pedido.status === "FECHADO" && temCupom(pedido.nota) ? pedido.nota : null;

  const estornar = (pagamentoId: string, rotulo: string, clientIdDoEstorno = novoClientId()) => pedirAutorizacao({
    titulo: "Estornar pagamento",
    resumo: `${rotulo}. Informe o motivo e a senha do PDV de quem autoriza.`,
    pedeMotivo: true,
    executar: (autorizacao, motivo) => tentar(async () => aoAtualizar(await pdv.estornar(clientIdDoEstorno, pagamentoId, motivo, autorizacao))),
  });

  return (
    <section className="pdv-fechamento" aria-labelledby="pdv-fechamento-titulo">
      <h2 id="pdv-fechamento-titulo">Pagamento</h2>
      <dl className="pdv-resumo-pagamento">
        <div className="sh-total"><dt>Total com serviço</dt><dd>{reais(pedido.totais.total)}</dd></div>
        <div><dt>Pago</dt><dd>{reais(pedido.situacao.pago)}</dd></div>
        <div className="pdv-destaque"><dt>Falta</dt><dd>{reais(restante)}</dd></div>
        {centavos(pedido.situacao.troco) > 0 && <div className="pdv-troco"><dt>Troco</dt><dd>{reais(pedido.situacao.troco)}</dd></div>}
      </dl>
      <p className="pdv-composicao">
        Consumo {reais(pedido.totais.subtotal)} · serviço {reais(pedido.totais.taxaServico)}
        {descontoDaConta > 0 && <> · desconto −{reais(descontoDaConta)}</>}
      </p>

      {aprovados.length > 0 && (
        <ul className="pdv-pagamentos">
          {aprovados.map((p) => (
            <li key={p.id}>
              <span>{ROTULO_FORMA[p.forma]}{p.pagadorRotulo ? ` · ${p.pagadorRotulo}` : ""}</span>
              <strong>{reais(p.valor)}</strong>
              {pedido.status === "ABERTO" && (
                <button type="button" className="pdv-desfazer" aria-label={`Estornar ${ROTULO_FORMA[p.forma]} de ${reais(p.valor)}`} onClick={() => estornar(p.id, `${ROTULO_FORMA[p.forma]} de ${reais(p.valor)}`)}>
                  <Undo2 size={16} aria-hidden /> Desfazer
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {pedido.status === "ABERTO" && aprovados.length === 0 && ativos.length > 0 && (
        <details className="pdv-form pdv-dividir-conta">
          <summary><Split size={16} aria-hidden /> Dividir a conta <small className="pdv-muted">(uma nota fiscal por pessoa)</small></summary>
          <div className="pdv-campo">
            <span id="pdv-dividir-conta">Dividir a conta: uma nota fiscal por pessoa</span>
            <div className="pdv-linha-campos">
              <div className="pdv-contador" role="group" aria-labelledby="pdv-dividir-conta">
                <button type="button" aria-label="Menos uma parte" disabled={partesDaDivisao <= PARTES_MIN} onClick={() => setPartesDaDivisao((p) => Math.max(PARTES_MIN, p - 1))}>−</button>
                <output aria-live="polite">{partesDaDivisao}</output>
                <button type="button" aria-label="Mais uma parte" disabled={partesDaDivisao >= PARTES_MAX} onClick={() => setPartesDaDivisao((p) => Math.min(PARTES_MAX, p + 1))}>+</button>
              </div>
              <Botao variante="secundario" onClick={() => void dividir()} disabled={ocupado} icone={<Split size={16} aria-hidden />}>
                {ocupado ? "Dividindo…" : `Dividir em ${partesDaDivisao}`}
              </Botao>
            </div>
            <small className="pdv-muted">
              Cerca de {reais(dividirIgual(centavos(pedido.totais.total), partesDaDivisao)[0] ?? 0)} cada, com o serviço. Depois de dividir, a conta não aceita
              mais itens nem desconto; para mudar, desfaça a divisão (antes de qualquer pagamento).
            </small>
          </div>
        </details>
      )}

      {restante > 0 && pedido.status === "ABERTO" && (
        <div className="pdv-form pdv-pagar">
          <div className="pdv-pagar__formas">
          <fieldset className="pdv-segmentos">
            <legend>Dividir</legend>
            {([["valor", "Valor livre"], ["pessoas", "Por pessoa"], ["itens", "Por item"]] as const).map(([m, rotulo]) => (
              <label key={m} className={modo === m ? "ativo" : ""}>
                <input type="radio" name="pdv-modo" checked={modo === m} onChange={() => { setModo(m); setValorTexto(""); }} /> {rotulo}
              </label>
            ))}
          </fieldset>

          {modo === "pessoas" && (
            <div className="pdv-campo">
              <span id="pdv-dividir-pessoas">Dividir o que falta entre</span>
              <div className="pdv-contador" role="group" aria-labelledby="pdv-dividir-pessoas">
                <button type="button" aria-label="Menos uma pessoa" onClick={() => setPessoas((p) => Math.max(1, p - 1))}>−</button>
                <output aria-live="polite">{pessoas}</output>
                <button type="button" aria-label="Mais uma pessoa" onClick={() => setPessoas((p) => Math.min(99, p + 1))}>+</button>
              </div>
              <small className="pdv-muted">{dividirIgual(restante, Math.max(1, pessoas)).map((v) => reais(v)).join(" · ")}</small>
            </div>
          )}

          {modo === "itens" && (
            <fieldset className="pdv-itens-divisao">
              <legend>Itens que esta pessoa paga</legend>
              {ativos.map((item) => (
                <label key={item.id}>
                  <input type="checkbox" checked={itensEscolhidos.includes(item.id)}
                    onChange={(e) => { setValorTexto(""); setItensEscolhidos((atual) => (e.target.checked ? [...atual, item.id] : atual.filter((x) => x !== item.id))); }} />
                  <span>{Number(item.quantidade).toLocaleString("pt-BR")}x {item.descricao}</span>
                  <span className="pdv-num">{reais(partes.get(item.id) ?? 0)}</span>
                </label>
              ))}
              <small className="pdv-muted">O valor de cada item já inclui o serviço, o desconto e o acréscimo, proporcionalmente.</small>
            </fieldset>
          )}

          <CamposDaForma forma={forma} aoForma={setForma} credenciadoras={maquininhas.length ? [] : credenciadoras}
            bandeira={bandeira} aoBandeira={setBandeira} credenciadoraId={credenciadoraId} aoCredenciadora={setCredenciadoraId}
            descricaoOutro={descricaoOutro} aoDescricao={setDescricaoOutro} />
          <CamposDaMaquininha forma={forma} maquina={maquina} />
          <Campo rotulo="Quem paga (opcional)" value={pagador} maxLength={60} placeholder="Ex.: cliente 1" onChange={(e) => setPagador(e.target.value)} />
          </div>

          <div className="pdv-pagar__valor">
            <Campo rotulo="Valor (R$)" inputMode="decimal" value={valorTexto} placeholder={emTexto(sugerido).replace(".", ",")} onChange={(e) => setValorTexto(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void pagar(); } }}
              ajuda={forma === "DINHEIRO" ? "Em dinheiro, digite o que o cliente entregou: o troco aparece abaixo." : `Sugerido: ${reais(sugerido)}`} />
            {forma === "DINHEIRO" && (
              <div className="pdv-atalhos" role="group" aria-label="Valores rápidos">
                <button type="button" aria-pressed={!valorTexto.trim()} onClick={() => setValorTexto("")}>Exato</button>
                {CEDULAS_RAPIDAS.map((nota) => (
                  <button key={nota} type="button" aria-pressed={valorTexto.trim() === String(nota)} onClick={() => setValorTexto(String(nota))}>R$ {nota}</button>
                ))}
              </div>
            )}
          <TecladoNumerico rotulo="valor do pagamento" comVirgula desabilitado={ocupado}
            aoTeclar={(t) => setValorTexto((atual) => teclarNoTexto(atual, t, { decimal: true }))}
            aoApagar={() => setValorTexto((atual) => atual.slice(0, -1))} aoLimpar={() => setValorTexto("")} />

          <div className="pdv-pagar__rodape">
            {trocoAgora > 0 && (
              <p className="pdv-troco-previa" role="status">
                Troco: <strong>{reais(trocoAgora)}</strong>
                {trocoDaParte > 0 && <> · entregou {reais(entregue)}, a parte é {reais(valor)}</>}
              </p>
            )}
            {avisoDeValorAlto && (
              <Aviso tom="aviso" titulo="Valor alto: confira se não sobrou um zero.">
                {`Foram digitados ${reais(entregue)}, mais de ${FATOR_VALOR_ALTO} vezes o valor desta parte (${reais(sugerido)}). Se estiver certo, é só registrar.`}
              </Aviso>
            )}
            {previa?.erro && <Aviso tom="aviso" titulo={previa.erro} />}
            {erro && <Aviso tom="erro" titulo={erro} />}
            <Botao tamanho="g" cheio onClick={() => void pagar()} disabled={ocupado || !previa || Boolean(previa.erro)}>
              {ocupado ? "Registrando…" : `Registrar ${ROTULO_FORMA[forma]} de ${reais(Number.isNaN(valor) ? 0 : valor)}`}
            </Botao>
          </div>
          </div>
        </div>
      )}

      {restante === 0 && pedido.status === "ABERTO" && (
        <div className="pdv-form">
          {erro && <Aviso tom="erro" titulo={erro} />}
          <SemCupom marcado={semCupom} aoMudar={setSemCupom} />
          <Botao tamanho="g" cheio onClick={() => void fechar()} disabled={ocupado || ativos.length === 0} icone={<CheckCircle2 size={16} aria-hidden />}>
            {ocupado ? "Fechando…" : "Fechar a conta"}
          </Botao>
        </div>
      )}
      {notaPendente && (
        <div className="pdv-form pdv-nota-pendente" role="status">
          <Aviso tom={notaPendente.tom === "error" ? "erro" : "aviso"} titulo="Conta paga, esperando a nota fiscal.">{notaPendente.texto}</Aviso>
          {erro && <Aviso tom="erro" titulo={erro} />}
          {notaPendente.podeReenviar && (
            <Botao tamanho="g" cheio onClick={() => void reenviar()} disabled={ocupado} icone={<RefreshCw size={16} aria-hidden />}>
              {ocupado ? "Enviando…" : "Reenviar a nota"}
            </Botao>
          )}
        </div>
      )}
      {pedido.status === "FECHADO" && !notaAutorizada && <Aviso tom="sucesso" titulo="Conta fechada." />}
      {notaAutorizada && (
        <div className="pdv-form pdv-nota-pendente pdv-sucesso">
          <Aviso tom={tomDaNota(notaAutorizada) === "warning" ? "aviso" : "sucesso"} titulo="Conta fechada">{textoDaNota(notaAutorizada)}</Aviso>
          {centavos(pedido.trocoValor) > 0 && (
            <p className="pdv-troco-sucesso" role="status"><span>Troco a devolver</span><strong>{reais(pedido.trocoValor)}</strong></p>
          )}
          {erro && <Aviso tom="erro" titulo={erro} />}
          <div className="pdv-linha-campos">
            <Botao tamanho="g" cheio onClick={() => void imprimirCupom()} disabled={ocupado} icone={<Printer size={16} aria-hidden />}>Imprimir cupom fiscal</Botao>
            <Botao variante="secundario" onClick={aoFechar}>Voltar</Botao>
          </div>
        </div>
      )}
      {portal}
    </section>
  );
}
