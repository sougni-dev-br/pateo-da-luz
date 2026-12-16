// Conta dividida: um cartão por parte. Cada pessoa informa o CPF (opcional), paga a sua parte e, ao fechar,
// recebe a sua NFC-e. A conta fecha quando a última parte conclui (docs/PDV_CONTA_DIVIDIDA_PLANO.md §3).
import { CheckCircle2, Printer, RefreshCw, Split, Undo2 } from "lucide-react";
import { useState } from "react";

import { ROTULO_FORMA, novoClientId, pdv, type CredenciadoraDoCatalogo, type MaquininhaDoCatalogo, type Forma, type ParteDaConta, type Pedido } from "../../api/pdv";
import { centavos, emTexto, reais } from "../../lib/dinheiro";
import { Aviso, Botao, Campo } from "../../ui";
import { CEDULAS_RAPIDAS, CamposDaForma, FATOR_VALOR_ALTO, PARTES_MAX, SemCupom, valorAlto, detalhesDoPagamento, previaDoPagamento, situacaoDaNotaFiscal, temCupom, textoDaNota, tomDaNota } from "./Fechamento";
import { CamposDaMaquininha, useMaquininha } from "./Maquininha";
import { useImpressaoDoDanfe } from "./ImpressaoDanfe";
import type { PedidoDeAutorizacao } from "./PinDeSupervisor";
import { TecladoNumerico, teclarNoTexto } from "./TecladoNumerico";
import { tentar, useAcao } from "./useAcao";

type Props = {
  pedido: Pedido;
  credenciadoras?: CredenciadoraDoCatalogo[];
  maquininhas?: MaquininhaDoCatalogo[];
  aoAtualizar: (pedido: Pedido) => void;
  aoFechar: () => void;
  pedirAutorizacao: (pedido: PedidoDeAutorizacao) => void;
};

const ROTULO_DA_PARTE: Record<ParteDaConta["status"], string> = { ABERTA: "A receber", AGUARDANDO_NOTA: "Esperando a nota", CONCLUIDA: "Fechada" };

export function ContaDividida({ pedido, credenciadoras = [], maquininhas = [], aoAtualizar, aoFechar, pedirAutorizacao }: Props) {
  const divisao = pedido.divisao!;
  const abertas = divisao.partes.filter((p) => p.status === "ABERTA");
  const [escolhida, setEscolhida] = useState<string | null>(() => abertas[0]?.id ?? null);
  const [refazendo, setRefazendo] = useState(false);
  const [novasPartes, setNovasPartes] = useState(() => Math.max(1, abertas.length));
  const { ocupado, erro, rodar } = useAcao();
  const { imprimir, portal } = useImpressaoDoDanfe();

  const semPagamento = !pedido.pagamentos.some((p) => p.status === "APROVADO");
  const podeDesfazer = pedido.status === "DIVIDIDA" && semPagamento && abertas.length === divisao.partes.length;
  const parte = divisao.partes.find((p) => p.id === escolhida) ?? null;

  async function desfazer() {
    const atualizado = await rodar(() => pdv.desfazerDivisao(pedido.id));
    if (atualizado) aoAtualizar(atualizado);
  }

  const refazer = (clientId = novoClientId()) => pedirAutorizacao({
    titulo: "Dividir de novo o que falta",
    resumo: `As ${abertas.length} parte(s) ainda a receber viram ${novasPartes}. As partes fechadas não mudam. Informe o motivo e a senha do PDV de quem autoriza.`,
    pedeMotivo: true,
    executar: (autorizacao, motivo) => tentar(async () => {
      const atualizado = await pdv.redividir(clientId, pedido.id, novasPartes, motivo, autorizacao);
      setRefazendo(false);
      setEscolhida(atualizado.divisao?.partes.find((p) => p.status === "ABERTA")?.id ?? null);
      aoAtualizar(atualizado);
    }),
  });

  async function imprimirCupom(parteId: string) {
    const danfe = await rodar(() => pdv.danfeDaParte(pedido.id, parteId));
    if (danfe) imprimir(danfe);
  }

  return (
    <section className="pdv-fechamento" aria-labelledby="pdv-fechamento-titulo">
      <h2 id="pdv-fechamento-titulo">Conta dividida em {divisao.pessoas}</h2>
      <dl className="pdv-resumo-pagamento">
        <div className="sh-total"><dt>Total com serviço</dt><dd>{reais(pedido.totais.total)}</dd></div>
        <div className="pdv-destaque"><dt>Partes fechadas</dt><dd>{divisao.concluidas} de {divisao.pessoas}</dd></div>
      </dl>

      <ol className="pdv-partes" aria-label="Partes da conta">
        {divisao.partes.map((p) => (
          <li key={p.id}>
            <button type="button" className={`pdv-parte pdv-parte-${p.status.toLowerCase()}${p.id === escolhida ? " ativa" : ""}`}
              aria-pressed={p.id === escolhida} onClick={() => setEscolhida(p.id)}>
              <span className="pdv-parte-nome">Pessoa {p.ordem}</span>
              <strong>{reais(p.total)}</strong>
              <span className="pdv-parte-status">
                {ROTULO_DA_PARTE[p.status]}
                {p.status === "ABERTA" && centavos(p.situacao.pago) > 0 ? ` · falta ${reais(p.situacao.restante)}` : ""}
                {p.consumidorFinal ? ` · ${p.consumidorTipo ?? "CPF"} final ${p.consumidorFinal}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {parte && (
        <CartaoDaParte key={parte.id} pedido={pedido} parte={parte} credenciadoras={credenciadoras} maquininhas={maquininhas}
          aoAtualizar={aoAtualizar} pedirAutorizacao={pedirAutorizacao} imprimirCupom={imprimirCupom}
          aoProxima={(atualizado) => setEscolhida(atualizado.divisao?.partes.find((p) => p.status === "ABERTA")?.id ?? parte.id)} />
      )}

      {erro && <Aviso tom="erro" titulo={erro} />}
      {pedido.status === "DIVIDIDA" && (
        <div className="pdv-linha-campos pdv-acoes-divisao">
          {podeDesfazer && (
            <Botao variante="secundario" onClick={() => void desfazer()} disabled={ocupado} icone={<Undo2 size={16} aria-hidden />}>Desfazer a divisão</Botao>
          )}
          {!podeDesfazer && abertas.length > 0 && !refazendo && (
            <Botao variante="secundario" onClick={() => { setNovasPartes(Math.max(1, abertas.length)); setRefazendo(true); }} icone={<Split size={16} aria-hidden />}>Dividir de novo o que falta</Botao>
          )}
        </div>
      )}
      {refazendo && (
        <div className="pdv-form pdv-dividir-conta">
          <div className="pdv-campo">
            <span id="pdv-refazer">O que falta ({abertas.length} parte(s)) fica dividido em</span>
            <div className="pdv-linha-campos">
              <div className="pdv-contador" role="group" aria-labelledby="pdv-refazer">
                <button type="button" aria-label="Menos uma parte" disabled={novasPartes <= 1} onClick={() => setNovasPartes((n) => Math.max(1, n - 1))}>−</button>
                <output aria-live="polite">{novasPartes}</output>
                <button type="button" aria-label="Mais uma parte" disabled={novasPartes >= PARTES_MAX} onClick={() => setNovasPartes((n) => Math.min(PARTES_MAX, n + 1))}>+</button>
              </div>
              <Botao tamanho="g" cheio onClick={() => refazer()}>Dividir (pede supervisor)</Botao>
              <Botao variante="secundario" onClick={() => setRefazendo(false)}>Cancelar</Botao>
            </div>
            <small className="pdv-muted">Uma parte a receber com pagamento precisa ser estornada ou fechada antes.</small>
          </div>
        </div>
      )}
      {pedido.status === "FECHADO" && (
        <div className="pdv-form">
          <Aviso tom="sucesso" titulo="Conta fechada: todas as partes pagas." />
          <Botao variante="secundario" onClick={aoFechar}>Voltar</Botao>
        </div>
      )}
      {portal}
    </section>
  );
}

type CartaoProps = {
  pedido: Pedido; parte: ParteDaConta; credenciadoras: CredenciadoraDoCatalogo[]; maquininhas: MaquininhaDoCatalogo[];
  aoAtualizar: (pedido: Pedido) => void; pedirAutorizacao: (pedido: PedidoDeAutorizacao) => void;
  imprimirCupom: (parteId: string) => Promise<void>; aoProxima: (pedido: Pedido) => void;
};

function CartaoDaParte({ pedido, parte, credenciadoras, maquininhas, aoAtualizar, pedirAutorizacao, imprimirCupom, aoProxima }: CartaoProps) {
  const restante = centavos(parte.situacao.restante);
  const [forma, setForma] = useState<Forma>("DINHEIRO");
  const [valorTexto, setValorTexto] = useState("");
  const [bandeira, setBandeira] = useState("");
  const [credenciadoraId, setCredenciadoraId] = useState("");
  const [descricaoOutro, setDescricaoOutro] = useState("");
  const maquina = useMaquininha(maquininhas);
  const [documento, setDocumento] = useState("");
  const [semCupom, setSemCupom] = useState(false);
  // Um clientId por tentativa: reenviar o mesmo pagamento (rede caiu) não cobra duas vezes.
  const [clientId, setClientId] = useState(novoClientId);
  const [clientIdDoFechamento, setClientIdDoFechamento] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();

  const pagamentos = pedido.pagamentos.filter((p) => p.status === "APROVADO" && p.parteId === parte.id);
  const valor = valorTexto.trim() ? centavos(valorTexto) : restante;
  const previa = Number.isNaN(valor) ? null : previaDoPagamento(restante, forma, valor);
  const aberta = parte.status === "ABERTA";
  const avisoDeValorAlto = forma === "DINHEIRO" && valorAlto(valor, restante);

  async function salvarCpf(texto: string | null) {
    const atualizado = await rodar(() => pdv.consumidorDaParte(pedido.id, parte.id, texto));
    if (!atualizado) return;
    setDocumento("");
    aoAtualizar(atualizado);
  }

  async function pagar() {
    if (Number.isNaN(valor) || valor <= 0) return setErro("Informe um valor maior que zero, por exemplo 50,00.");
    if (previa?.erro) return setErro(previa.erro);
    const detalhes = detalhesDoPagamento(forma, bandeira, credenciadoraId, descricaoOutro);
    if ("erro" in detalhes) return setErro(detalhes.erro);
    const aparelho = maquina.detalhes(forma);
    if ("erro" in aparelho) return setErro(aparelho.erro);
    const atualizado = await rodar(() => pdv.pagar(pedido.id, { clientId, forma, valor: emTexto(valor), parteId: parte.id, ...detalhes, ...aparelho }));
    if (!atualizado) return;
    aoAtualizar(atualizado);
    setClientId(novoClientId());
    setValorTexto("");
    setBandeira("");
    setDescricaoOutro("");
    maquina.limpar();
  }

  async function fechar() {
    const atualizado = await rodar(() => pdv.fecharParte(clientIdDoFechamento, pedido.id, parte.id));
    if (!atualizado) return;
    // O cupom pode ser cancelado e a parte reabrir: o próximo fechamento é outra ação.
    setClientIdDoFechamento(novoClientId());
    aoAtualizar(atualizado);
    const fechada = atualizado.divisao?.partes.find((p) => p.id === parte.id);
    if (fechada?.status === "CONCLUIDA" && temCupom(fechada.nota) && !semCupom) await imprimirCupom(parte.id);
    if (fechada?.status === "CONCLUIDA") aoProxima(atualizado);
  }

  async function reenviar() {
    const atualizado = await rodar(() => pdv.reenviarNotaDaParte(pedido.id, parte.id));
    if (atualizado) aoAtualizar(atualizado);
  }

  const estornar = (pagamentoId: string, rotulo: string, clientIdDoEstorno = novoClientId()) => pedirAutorizacao({
    titulo: "Estornar pagamento",
    resumo: `${rotulo} da pessoa ${parte.ordem}. Informe o motivo e a senha do PDV de quem autoriza.`,
    pedeMotivo: true,
    executar: (autorizacao, motivo) => tentar(async () => aoAtualizar(await pdv.estornar(clientIdDoEstorno, pagamentoId, motivo, autorizacao))),
  });

  const notaPendente = parte.status === "AGUARDANDO_NOTA" ? situacaoDaNotaFiscal(parte.nota) : null;
  const notaAutorizada = parte.status === "CONCLUIDA" && temCupom(parte.nota) ? parte.nota : null;

  return (
    <div className="pdv-form pdv-cartao-parte" aria-label={`Pessoa ${parte.ordem}`} role="group">
      <dl className="pdv-resumo-pagamento">
        <div><dt>Pessoa {parte.ordem}</dt><dd>{reais(parte.total)}</dd></div>
        <div><dt>Pago</dt><dd>{reais(parte.situacao.pago)}</dd></div>
        <div className="pdv-destaque"><dt>Falta</dt><dd>{reais(restante)}</dd></div>
        {centavos(parte.situacao.troco) > 0 && <div className="pdv-troco"><dt>Troco</dt><dd>{reais(parte.situacao.troco)}</dd></div>}
      </dl>
      <small className="pdv-muted">Inclui {reais(parte.taxaServico)} de serviço.</small>

      {pagamentos.length > 0 && (
        <ul className="pdv-pagamentos">
          {pagamentos.map((p) => (
            <li key={p.id}>
              <span>{ROTULO_FORMA[p.forma]}</span>
              <strong>{reais(p.valor)}</strong>
              {aberta && (
                <button type="button" className="pdv-desfazer" aria-label={`Estornar ${ROTULO_FORMA[p.forma]} de ${reais(p.valor)}`} onClick={() => estornar(p.id, `${ROTULO_FORMA[p.forma]} de ${reais(p.valor)}`)}>
                  <Undo2 size={16} aria-hidden /> Desfazer
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {aberta && (
        <details className="pdv-detalhes pdv-cpf-da-parte" open={Boolean(parte.consumidorFinal) || undefined}>
          <summary>CPF/CNPJ na nota <small className="pdv-muted">{parte.consumidorFinal ? `${parte.consumidorTipo ?? "CPF"} final ${parte.consumidorFinal}` : "(opcional)"}</small></summary>
        <div className="pdv-linha-campos">
          <Campo rotulo="CPF ou CNPJ na nota (opcional)" inputMode="numeric" value={documento} maxLength={20}
            placeholder={parte.consumidorFinal ? `${parte.consumidorTipo ?? "CPF"} final ${parte.consumidorFinal}` : "Só números"}
            onChange={(e) => setDocumento(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && documento.trim()) { e.preventDefault(); void salvarCpf(documento); } }} />
          <Botao variante="secundario" onClick={() => void salvarCpf(documento)} disabled={ocupado || !documento.trim()}>Informar</Botao>
          {parte.consumidorFinal && <Botao variante="secundario" onClick={() => void salvarCpf(null)} disabled={ocupado}>Tirar</Botao>}
        </div>
        </details>
      )}

      {aberta && restante > 0 && (
        <div className="pdv-pagar">
          <div className="pdv-pagar__formas">
          <CamposDaForma forma={forma} aoForma={setForma} credenciadoras={maquininhas.length ? [] : credenciadoras}
            bandeira={bandeira} aoBandeira={setBandeira} credenciadoraId={credenciadoraId} aoCredenciadora={setCredenciadoraId}
            descricaoOutro={descricaoOutro} aoDescricao={setDescricaoOutro} />
          <CamposDaMaquininha forma={forma} maquina={maquina} />
          </div>
          <div className="pdv-pagar__valor">
          <Campo rotulo="Valor (R$)" inputMode="decimal" value={valorTexto} placeholder={emTexto(restante).replace(".", ",")}
            onChange={(e) => setValorTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void pagar(); } }}
            ajuda={forma === "DINHEIRO" ? "Em dinheiro, digite o que a pessoa entregou: o troco aparece abaixo." : `A parte: ${reais(restante)}`} />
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
            {previa && !previa.erro && previa.troco > 0 && <p className="pdv-troco-previa" role="status">Troco: <strong>{reais(previa.troco)}</strong></p>}
            {avisoDeValorAlto && (
              <Aviso tom="aviso" titulo="Valor alto: confira se não sobrou um zero.">
                {`Foram digitados ${reais(valor)}, mais de ${FATOR_VALOR_ALTO} vezes o valor desta parte (${reais(restante)}). Se estiver certo, é só registrar.`}
              </Aviso>
            )}
            {previa?.erro && <Aviso tom="aviso" titulo={previa.erro} />}
            <Botao tamanho="g" cheio onClick={() => void pagar()} disabled={ocupado || !previa || Boolean(previa.erro)}>
              {ocupado ? "Registrando…" : `Registrar ${ROTULO_FORMA[forma]} de ${reais(Number.isNaN(valor) ? 0 : valor)}`}
            </Botao>
          </div>
          </div>
        </div>
      )}

      {aberta && restante === 0 && (
        <>
          <SemCupom marcado={semCupom} aoMudar={setSemCupom} />
          <Botao tamanho="g" cheio onClick={() => void fechar()} disabled={ocupado} icone={<CheckCircle2 size={16} aria-hidden />}>
            {ocupado ? "Fechando…" : `Fechar a parte da pessoa ${parte.ordem}`}
          </Botao>
        </>
      )}

      {notaPendente && (
        <>
          <Aviso tom={notaPendente.tom === "error" ? "erro" : "aviso"} titulo="Parte paga, esperando a nota fiscal.">{notaPendente.texto}</Aviso>
          {notaPendente.podeReenviar && (
            <Botao tamanho="g" cheio onClick={() => void reenviar()} disabled={ocupado} icone={<RefreshCw size={16} aria-hidden />}>
              {ocupado ? "Enviando…" : "Reenviar a nota"}
            </Botao>
          )}
        </>
      )}
      {parte.status === "CONCLUIDA" && !notaAutorizada && <Aviso tom="sucesso" titulo="Parte fechada." />}
      {notaAutorizada && (
        <>
          <Aviso tom={tomDaNota(notaAutorizada) === "warning" ? "aviso" : "sucesso"} titulo="Parte fechada">{textoDaNota(notaAutorizada)}</Aviso>
          {centavos(parte.trocoValor) > 0 && (
            <p className="pdv-troco-sucesso" role="status"><span>Troco a devolver</span><strong>{reais(parte.trocoValor)}</strong></p>
          )}
          <Botao tamanho="g" cheio onClick={() => void imprimirCupom(parte.id)} disabled={ocupado} icone={<Printer size={16} aria-hidden />}>Imprimir cupom fiscal</Botao>
        </>
      )}
      {erro && <Aviso tom="erro" titulo={erro} />}
    </div>
  );
}
