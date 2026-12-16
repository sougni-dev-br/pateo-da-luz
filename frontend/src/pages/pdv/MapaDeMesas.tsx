import { Grid3x3, Keyboard, Plus, SlidersHorizontal, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import { MODOS_PADRAO, novoClientId, pdv, type ComandaNoMapa, type Mapa, type MesaNoMapa } from "../../api/pdv";
import { Aviso, Botao, Campo, MesaTile, Painel, Seletor } from "../../ui";
import { centavos, reais } from "../../lib/dinheiro";
import { DialogoDePreferencias, usePreferencias } from "./MinhasPreferencias";
import { TecladoNumerico, teclarNoTexto } from "./TecladoNumerico";
import { useAcao } from "./useAcao";
import { useAoVivo } from "./useAoVivo";
import "./venda.css";

/** Rede de segurança: o aviso ao vivo é o que atualiza; esta releitura só cobre um aviso perdido. */
const ATUALIZAR_MS = 60_000;
const STATUS: Record<MesaNoMapa["status"], string> = { LIVRE: "Livre", OCUPADA: "Ocupada", CONTA_PEDIDA: "Conta pedida" };

/** Com mouse e teclado físico o campo já nasce focado; no toque, não abre o teclado do aparelho por cima do da tela. */
const comMouse = () => typeof window.matchMedia !== "function" || window.matchMedia("(pointer: fine)").matches;

type TipoDeNumero = "mesa" | "cartao";
/** Com os dois modos ligados, lembra no aparelho qual número a pessoa estava usando. */
const CHAVE_DO_TIPO = "pdv.tipoDeNumero";
const tipoLembrado = (): TipoDeNumero => (localStorage.getItem(CHAVE_DO_TIPO) === "cartao" ? "cartao" : "mesa");

export function minutosDesde(iso: string, agora = Date.now()) {
  const minutos = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000));
  return minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, "0")}`;
}

type Props = {
  sessaoId: string; podeVender: boolean; aoAbrirConta: (pedidoId: string) => void;
  /** Veio da rotina Balcão: abre a venda de balcão na entrada, uma vez só. `balcao` lembra a que este aparelho abriu. */
  abrirBalcao?: boolean; aoTomarBalcao?: () => void; balcao?: MutableRefObject<string | null>;
};

export function MapaDeMesas({ sessaoId, podeVender, aoAbrirConta, abrirBalcao = false, aoTomarBalcao, balcao }: Props) {
  const [mapa, setMapa] = useState<Mapa | null>(null);
  const [escolha, setEscolha] = useState<MesaNoMapa | null>(null);
  const [numero, setNumero] = useState("");
  const [fichaDaMesa, setFichaDaMesa] = useState("");
  const [tipoEscolhido, setTipoEscolhido] = useState<TipoDeNumero>(tipoLembrado);
  const [aviso, setAviso] = useState<string | null>(null);
  // A atualização do mapa e a abertura de mesa têm estados separados: atualizar não trava toque nem teclado.
  const { erro, rodar } = useAcao();
  const abertura = useAcao();
  const abrindo = useRef(false);
  const preferencias = usePreferencias();
  const { recarregar: recarregarPreferencias } = preferencias;
  const [vendoPreferencias, setVendoPreferencias] = useState(false);
  // A tela de venda é só o digitador; a grade de mesas (e as comandas de balcão) abre quando a pessoa pede.
  const [vendoMesas, setVendoMesas] = useState(false);
  const [filtro, setFiltro] = useState<"todas" | "livres" | "ocupadas" | "conta">("todas");

  // Abrir a mesa é um toque, sem perguntar pessoas: a divisão (se houver) é decidida no fechamento.
  // A ref abrindo segura o toque duplo. Se a abertura falhar (a rede caiu depois de o servidor gravar), tocar de novo
  // na mesma mesa reenvia o mesmo clientId e recebe a mesma conta, em vez de abrir uma segunda comanda.
  const tentativa = useRef<{ alvo: string; clientId: string } | null>(null);
  // Uma mesa, o número de uma comanda do cliente, ou null para a venda de balcão. Na mesa, a comanda é a de quem paga a própria conta.
  const abrir = async (destino: MesaNoMapa | number | null, naMesa?: number) => {
    if (abrindo.current) return;
    const cartao = typeof destino === "number" ? destino : naMesa;
    const mesaId = typeof destino === "number" ? undefined : destino?.id;
    const alvo = mesaId ? `${mesaId}${cartao !== undefined ? `-${cartao}` : ""}` : cartao !== undefined ? `cartao-${cartao}` : "balcao";
    if (tentativa.current?.alvo !== alvo) tentativa.current = { alvo, clientId: novoClientId() };
    const { clientId } = tentativa.current;
    abrindo.current = true;
    const pedido = await abertura.rodar(() => pdv.abrirComanda({ clientId, mesaId, cartao, sessaoId })).finally(() => { abrindo.current = false; });
    if (!pedido) return;
    tentativa.current = null;
    aoAbrirConta(pedido.id);
    return pedido.id;
  };

  // As preferências vêm junto: no aparelho compartilhado, quem opera pode ter mudado desde a última vez.
  const carregar = useCallback(() => { void recarregarPreferencias(); return rodar(async () => setMapa(await pdv.mapa())); }, [rodar, recarregarPreferencias]);
  useEffect(() => {
    void carregar();
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void carregar(); }, ATUALIZAR_MS);
    const aoVoltar = () => void carregar();
    window.addEventListener("focus", aoVoltar);
    return () => { window.clearInterval(id); window.removeEventListener("focus", aoVoltar); };
  }, [carregar]);

  // Ao vivo: alguém abriu, lançou ou fechou uma mesa; relê calado (sem aviso de erro nem trava). Só a leitura mais
  // recente vale: uma resposta atrasada não desfaz outra mais nova.
  const leituras = useRef(0);
  useAoVivo(() => {
    const minha = ++leituras.current;
    void pdv.mapa().then((m) => { if (minha === leituras.current) setMapa(m); }).catch(() => undefined);
  });

  // Espera o mapa para retomar a venda vazia em vez de abrir outra. O pedido é tomado antes de ir ao servidor,
  // para uma remontagem no meio do caminho não abrir a segunda.
  useEffect(() => {
    if (!abrirBalcao || !podeVender || !mapa) return;
    aoTomarBalcao?.();
    // Casa que passou a usar só o balcão e ainda tem mesa ou comanda aberta: mostra as contas antes de abrir outra venda.
    const m = mapa.modos ?? MODOS_PADRAO;
    if (!m.usaMesas && !m.usaComandas && (mapa.mesas.some((x) => x.comandas.length > 0) || (mapa.cartoes ?? []).length > 0)) return;
    const vazia = balcao?.current ? mapa.avulsas.find((c) => c.pedidoId === balcao.current && c.itens === 0) : undefined;
    if (vazia) return aoAbrirConta(vazia.pedidoId!);
    void abrir(null).then((id) => { if (id && balcao) balcao.current = id; });
  }, [abrirBalcao, mapa]); // eslint-disable-line react-hooks/exhaustive-deps

  const tocarMesa = (mesa: MesaNoMapa) => {
    const comPedido = mesa.comandas.filter((c) => c.pedidoId);
    // Cada comanda paga a sua: a mesa mostra as contas dela e recebe mais uma.
    if (fichaPaga && podeVender) { setFichaDaMesa(""); setAviso(null); setEscolha(mesa); }
    else if (comPedido.length === 1) aoAbrirConta(comPedido[0].pedidoId!);
    else if (comPedido.length > 1) setEscolha(mesa);
    else if (podeVender) void abrir(mesa);
  };

  // Pelo número, como tocar na mesa: abre a conta que existe ou abre a mesa livre.
  // O número digitado também fica numa ref: toques rápidos (dígito e OK em seguida) nunca leem um valor antigo.
  const digitado = useRef("");
  const teclar = (mudar: (atual: string) => string) => {
    setAviso(null);
    digitado.current = mudar(digitado.current);
    setNumero(digitado.current);
  };
  const modos = mapa?.modos ?? MODOS_PADRAO;
  const cartoes = mapa?.cartoes ?? [];
  const fichaPaga = modos.fichaNaMesa === "CONTA_PROPRIA" && modos.usaMesas && modos.usaComandas;
  const tipo: TipoDeNumero = modos.usaMesas && modos.usaComandas ? tipoEscolhido : modos.usaComandas ? "cartao" : "mesa";
  const trocarTipo = (novo: TipoDeNumero) => {
    teclar(() => "");
    localStorage.setItem(CHAVE_DO_TIPO, novo);
    setTipoEscolhido(novo);
  };
  const irParaComanda = () => {
    const texto = digitado.current;
    if (!mapa || !texto || abrindo.current) return;
    const cartao = Number(texto);
    teclar(() => "");
    const aberta = cartoes.find((c) => c.numero === cartao && c.pedidoId);
    if (aberta) return aoAbrirConta(aberta.pedidoId!);
    if (!podeVender) return setAviso(`A comanda ${cartao} não tem conta aberta para você ver.`);
    if (cartao < modos.comandaDe || cartao > modos.comandaAte) return setAviso(`As comandas vão de ${modos.comandaDe} a ${modos.comandaAte}.`);
    void abrir(cartao);
  };

  const abrirNaMesa = (mesa: MesaNoMapa) => {
    const cartao = Number(fichaDaMesa);
    if (!fichaDaMesa || abrindo.current) return;
    const aberta = cartoes.find((c) => c.numero === cartao && c.pedidoId);
    if (!aberta && (cartao < modos.comandaDe || cartao > modos.comandaAte)) return setAviso(`As comandas vão de ${modos.comandaDe} a ${modos.comandaAte}.`);
    setEscolha(null);
    // Já aberta, aqui ou em outro lugar: é a conta dela que se quer; a mesa se troca lá dentro.
    if (aberta) return aoAbrirConta(aberta.pedidoId!);
    void abrir(mesa, cartao);
  };

  const irParaMesa = () => {
    const texto = digitado.current;
    // Abrindo outra mesa: o número fica no campo para o próximo OK, nada some calado.
    if (!mapa || !texto || abrindo.current) return;
    const mesa = mapa.mesas.find((m) => m.numero === Number(texto));
    teclar(() => "");
    if (!mesa) return setAviso(`A mesa ${Number(texto)} não está cadastrada.`);
    const temConta = mesa.comandas.some((c) => c.pedidoId);
    if (!temConta && !podeVender) {
      return setAviso(mesa.status === "LIVRE"
        ? `A mesa ${mesa.numero} está livre e você não tem permissão para abrir mesa.`
        : `A mesa ${mesa.numero} não tem conta aberta para você ver.`);
    }
    tocarMesa(mesa);
  };

  const ocupado = abertura.ocupado;
  // Espera também a primeira leitura das preferências: quem esconde as livres não vê a grade inteira piscar.
  if (!mapa || !preferencias.lidas) return erro ? <div className="sh sh-venda"><Aviso tom="erro" titulo={erro} /></div> : <div className="sh sh-venda sh-carregando" aria-busy="true"><p className="sh-carregando__texto">Carregando mesas…</p><div className="sh-esqueleto" aria-hidden>{Array.from({ length: 8 }, (_, i) => <span key={i} />)}</div></div>;

  const livres = mapa.mesas.filter((m) => m.status === "LIVRE").length;
  // A comanda que está numa mesa já conta (e aparece) na mesa.
  const nasMesas = new Set(mapa.mesas.flatMap((m) => m.comandas.map((c) => c.id)));
  const soltas = cartoes.filter((c) => !nasMesas.has(c.id));
  const abertas = mapa.mesas.length - livres + mapa.avulsas.length + soltas.length;
  const esconderLivres = !preferencias.prefs.mostrarMesasLivres;
  const comFiltro = { todas: null, livres: "LIVRE", ocupadas: "OCUPADA", conta: "CONTA_PEDIDA" }[filtro];
  const semEscondidas = esconderLivres ? mapa.mesas.filter((m) => m.status !== "LIVRE") : mapa.mesas;
  // Quem escolhe um filtro quer ver aquela situação, mesmo que esconda as livres no dia a dia.
  const visiveis = comFiltro ? mapa.mesas.filter((m) => m.status === comFiltro) : semEscondidas;
  const quantas = (status: MesaNoMapa["status"]) => mapa.mesas.filter((m) => m.status === status).length;
  const erros = (
    <>
      {erro && <Aviso tom="erro" titulo={erro} />}
      {abertura.erro && <Aviso tom="erro" titulo={abertura.erro} />}
    </>
  );
  const dialogos = (
    <>
      <DialogoDePreferencias aberto={vendoPreferencias} aoFechar={() => setVendoPreferencias(false)} {...preferencias} />

      <Painel aberta={escolha !== null} aoFechar={() => setEscolha(null)} titulo={`Mesa ${escolha?.numero ?? ""}`} descricao={fichaPaga ? "Cada comanda paga a sua conta." : "Esta mesa tem mais de uma comanda aberta."}>
        <ul className="sh-venda sh-comandas">
          {escolha?.comandas.map((c) => <li key={c.id}><CartaoDaComanda comanda={c} naMesa aoAbrir={(id) => { setEscolha(null); aoAbrirConta(id); }} /></li>)}
        </ul>
        {fichaPaga && podeVender && escolha && (
          <form className="sh-venda pdv-ficha-abrir" onSubmit={(e) => { e.preventDefault(); abrirNaMesa(escolha); }}>
            <Campo rotulo="Comanda nº" value={fichaDaMesa} inputMode="numeric" maxLength={4} autoComplete="off" autoFocus
              onChange={(e) => { setAviso(null); setFichaDaMesa(e.target.value.replace(/\D/g, "").slice(0, 4)); }} />
            <Botao type="submit" disabled={ocupado || !fichaDaMesa}>Abrir nesta mesa</Botao>
            {aviso && <Aviso tom="aviso" titulo={aviso} />}
          </form>
        )}
        {podeVender && escolha && modos.usaMesas && (
          <Botao variante="secundario" cheio disabled={ocupado} onClick={() => { const mesa = escolha; setEscolha(null); void abrir(mesa); }}>
            {!fichaPaga ? "Abrir outra comanda nesta mesa" : escolha.comandas.length === 0 ? "Abrir a mesa sem comanda" : "Abrir conta sem comanda nesta mesa"}
          </Botao>
        )}
      </Painel>
    </>
  );

  const bloco = (mesa: MesaNoMapa) => {
    const total = mesa.comandas.reduce((s, c) => s + centavos(c.total), 0);
    const desde = mesa.comandas[0]?.abertaEm;
    const pessoas = mesa.comandas.reduce((s, c) => s + c.pessoas, 0);
    const dividida = mesa.comandas.find((c) => c.divisao)?.divisao;
    const producaoParada = mesa.comandas.some((c) => c.producaoParada);
    return (
      <li key={mesa.id}>
        <MesaTile
          numero={mesa.numero} onClick={() => tocarMesa(mesa)}
          situacao={mesa.status === "LIVRE" ? "livre" : mesa.status === "CONTA_PEDIDA" ? "conta" : "ocupada"}
          marcas={mesa.status === "LIVRE" ? [] : [...(producaoParada ? ["Produção não saiu"] : []), ...(dividida ? [rotuloDaDivisao(dividida)] : [])]}
          meta={mesa.status === "LIVRE" ? undefined : `${desde ? `${minutosDesde(desde)} · ` : ""}${pessoas} pess.`}
          valor={mesa.status === "LIVRE" ? undefined : reais(total)}
          disabled={mesa.status === "LIVRE" && (!podeVender || ocupado)}
          aria-label={`Mesa ${mesa.numero}${mesa.nome ? ` (${mesa.nome})` : ""}: ${dividida ? rotuloDaDivisao(dividida) : STATUS[mesa.status]}${mesa.status !== "LIVRE" ? `, ${reais(total)}` : ""}${producaoParada ? ", produção não saiu" : ""}`}
        />
      </li>
    );
  };
  const lista = (titulo: string, contas: ComandaNoMapa[], novaVenda = false) => contas.length > 0 && (
    <>
      <h2 className="pdv-subtitulo sh-disp">{titulo}</h2>
      <ul className="pdv-mesas">
        {novaVenda && podeVender && (
          <li><button type="button" className="sh-nova-venda" onClick={() => void abrir(null)} disabled={ocupado}><Plus size={22} aria-hidden /><span>Nova venda de balcão</span></button></li>
        )}
        {contas.map((c) => <li key={c.id}><CartaoDaComanda comanda={c} aoAbrir={aoAbrirConta} /></li>)}
      </ul>
    </>
  );
  const comandasAbertas = (
    <>
      {lista("Comandas abertas", soltas)}
      {lista("Contas de balcão", mapa.avulsas, modos.usaBalcao)}
    </>
  );

  if (!vendoMesas) {
    // Com conta aberta, as ocupadas ficam à vista à esquerda e o digitador vai para o canto direito.
    const ocupadas = mapa.mesas.filter((m) => m.status !== "LIVRE");
    const temVisor = ocupadas.length + mapa.avulsas.length + soltas.length > 0;
    const usaNumero = modos.usaMesas || modos.usaComandas;
    const deCartao = tipo === "cartao";
    const coisa = deCartao ? "comanda" : "mesa";
    const maximo = deCartao ? 4 : 3;
    const confirmar = deCartao ? irParaComanda : irParaMesa;
    const previa = previaDoNumero({ numero, deCartao, mapa, modos, podeVender });
    return (
      <section className={`sh sh-venda pdv-digitador${temVisor ? " pdv-digitador--com-visor" : ""}`} aria-label="Abrir conta">
        <div className="pdv-digitador-painel">
          {modos.usaMesas && modos.usaComandas && (
            <Seletor rotulo="Abrir por" valor={tipo} aoMudar={trocarTipo} opcoes={[{ valor: "mesa", rotulo: "Mesa" }, { valor: "cartao", rotulo: "Comanda" }]} />
          )}
          {usaNumero && (
            <form className="pdv-digitador-form" aria-label={`Abrir pelo número da ${coisa}`} onSubmit={(e) => { e.preventDefault(); confirmar(); }}>
              <label className="pdv-campo pdv-digitador-campo">
                <span>{deCartao ? "Comanda nº" : "Mesa nº"}</span>
                <input value={numero} inputMode="numeric" maxLength={maximo} autoComplete="off" placeholder="Digite e OK" autoFocus={comMouse()}
                  onChange={(e) => { const texto = e.target.value.replace(/\D/g, "").slice(0, maximo); teclar(() => texto); }} />
              </label>
              <TecladoNumerico rotulo={`número da ${coisa}`} okDesabilitado={ocupado}
                aoTeclar={(t) => teclar((atual) => teclarNoTexto(atual, t, { maximo }))}
                aoApagar={() => teclar((atual) => atual.slice(0, -1))} aoLimpar={() => teclar(() => "")} aoConfirmar={confirmar} />
              <p className={`sh-previa${previa.tom ? ` sh-previa--${previa.tom}` : ""}`} aria-live="polite">{previa.texto}</p>
              {aviso && <Aviso tom="aviso" titulo={aviso} />}
            </form>
          )}
          {erros}
          <div className="pdv-digitador-atalhos">
            {podeVender && modos.usaBalcao && <Botao className="pdv-atalho-balcao" variante="escuro" tamanho="g" icone={<Plus size={22} aria-hidden />} onClick={() => void abrir(null)} disabled={ocupado}>Balcão</Botao>}
            {modos.usaMesas && (
              <Botao variante="secundario" tamanho="g" icone={<Grid3x3 size={20} aria-hidden />} onClick={() => setVendoMesas(true)}>
                Ver mesas{abertas > 0 ? ` (${abertas} aberta${abertas === 1 ? "" : "s"})` : ""}
              </Botao>
            )}
            {podeVender && <Botao variante="secundario" tamanho="g" icone={<SlidersHorizontal size={20} aria-hidden />} onClick={() => setVendoPreferencias(true)}>Configurações</Botao>}
          </div>
        </div>
        {temVisor && (
          <section className="pdv-visor" aria-label={modos.usaComandas || cartoes.length > 0 ? "Contas abertas" : "Mesas ocupadas"}>
            {ocupadas.length > 0 && (
              <>
                <h2 className="pdv-subtitulo sh-disp">Mesas ocupadas</h2>
                <ul className="pdv-mesas">{ocupadas.map(bloco)}</ul>
              </>
            )}
            {comandasAbertas}
          </section>
        )}
        {dialogos}
      </section>
    );
  }

  return (
    <section className="sh sh-venda pdv-mapa" aria-labelledby="pdv-mapa-titulo">
      <div className="pdv-mapa-topo">
        <div>
          <h1 id="pdv-mapa-titulo" className="sh-disp">Mesas</h1>
          <p className="pdv-muted">{livres} livre{livres === 1 ? "" : "s"} de {mapa.mesas.length}{esconderLivres && livres > 0 ? " · livres escondidas" : ""}</p>
        </div>
        <div className="pdv-acoes">
          <Botao variante="secundario" icone={<Keyboard size={20} aria-hidden />} onClick={() => setVendoMesas(false)}>Teclado</Botao>
          {podeVender && <Botao variante="secundario" icone={<SlidersHorizontal size={20} aria-hidden />} onClick={() => setVendoPreferencias(true)}>Configurações</Botao>}
          {podeVender && modos.usaBalcao && <Botao variante="escuro" icone={<Plus size={20} aria-hidden />} onClick={() => void abrir(null)} disabled={ocupado}>Venda de balcão</Botao>}
        </div>
      </div>
      <div className="sh-mapa__filtros">
        <Seletor
          rotulo="Mostrar" valor={filtro} aoMudar={setFiltro}
          opcoes={[
            { valor: "todas", rotulo: `Todas ${mapa.mesas.length}` },
            { valor: "livres", rotulo: `Livres ${livres}` },
            { valor: "ocupadas", rotulo: `Ocupadas ${quantas("OCUPADA")}` },
            { valor: "conta", rotulo: `Conta pedida ${quantas("CONTA_PEDIDA")}` }
          ]}
        />
        <form className="sh-mapa__ir" onSubmit={(e) => { e.preventDefault(); irParaMesa(); }}>
          <Campo rotulo="Ir para a mesa" value={numero} inputMode="numeric" maxLength={3} autoComplete="off" placeholder="Nº e Enter"
            onChange={(e) => { const texto = e.target.value.replace(/\D/g, "").slice(0, 3); teclar(() => texto); }} />
        </form>
      </div>
      {aviso && <Aviso tom="aviso" titulo={aviso} />}
      {erros}

      {mapa.mesas.length === 0
        ? <Aviso tom="aviso" titulo="Nenhuma mesa cadastrada">Cadastre as mesas em PDV › Cadastros.</Aviso>
        : visiveis.length === 0
          ? <p className="pdv-muted pdv-mesas-escondidas">{filtro !== "todas" ? "Nenhuma mesa nesta situação." : "Nenhuma mesa ocupada agora. As livres estão escondidas nas suas preferências: abra a mesa pelo número, no teclado."}</p>
          : (
            <ul className="pdv-mesas">{visiveis.map(bloco)}</ul>
          )}

      {comandasAbertas}
      {dialogos}
    </section>
  );
}

function CartaoDaComanda({ comanda, aoAbrir, naMesa = false }: { comanda: ComandaNoMapa; aoAbrir: (pedidoId: string) => void; naMesa?: boolean }) {
  // A comanda 5 e a conta da mesa 5 podem estar lado a lado: cada uma diz o que é.
  const nome = comanda.cartao != null ? `Comanda ${comanda.cartao}` : naMesa ? `Mesa ${comanda.numero}` : `#${comanda.numero}`;
  return (
    <button type="button" className={`pdv-mesa pdv-mesa-${comanda.status === "CONTA_PEDIDA" ? "conta_pedida" : "ocupada"}`} disabled={!comanda.pedidoId} onClick={() => comanda.pedidoId && aoAbrir(comanda.pedidoId)}>
      <span className="pdv-mesa-numero">{nome}</span>
      <span className="pdv-mesa-status">
        {comanda.producaoParada ? "Produção não saiu" : comanda.divisao ? rotuloDaDivisao(comanda.divisao) : comanda.aguardandoNota ? "Paga · esperando a nota" : comanda.itens === 0 ? "Vazia" : `${comanda.itens} ${comanda.itens === 1 ? "item" : "itens"}`}
      </span>
      <strong className="pdv-mesa-total">{reais(comanda.total)}</strong>
      <span className="pdv-mesa-meta">{comanda.cartao != null || naMesa ? <><Users size={12} aria-hidden /> {comanda.pessoas} · </> : null}{minutosDesde(comanda.abertaEm)} · {horaDe(comanda.abertaEm)}</span>
    </button>
  );
}

type Previa = { texto: string; tom?: "ok" | "atencao" };

/** O que o OK vai fazer com o número digitado, dito antes do toque: evita abrir a mesa errada. */
export function previaDoNumero({ numero, deCartao, mapa, modos, podeVender }: { numero: string; deCartao: boolean; mapa: Mapa; modos: typeof MODOS_PADRAO; podeVender: boolean }): Previa {
  const coisa = deCartao ? "comanda" : "mesa";
  if (!numero) return { texto: `Digite o número da ${coisa}` };
  const n = Number(numero);
  if (!deCartao) {
    const mesa = mapa.mesas.find((m) => m.numero === n);
    if (!mesa) return { texto: `Mesa ${n}: não cadastrada`, tom: "atencao" };
    const contas = mesa.comandas.filter((c) => c.pedidoId);
    if (contas.length === 0) return podeVender ? { texto: `Mesa ${n}: livre. OK abre a mesa`, tom: "ok" } : { texto: `Mesa ${n}: livre. Você não tem permissão para abrir`, tom: "atencao" };
    const total = reais(mesa.comandas.reduce((s, c) => s + centavos(c.total), 0));
    return { texto: `Mesa ${n}: ${mesa.status === "CONTA_PEDIDA" ? "conta pedida" : "ocupada"} · ${total}. OK abre a conta`, tom: "ok" };
  }
  const aberta = (mapa.cartoes ?? []).find((c) => c.numero === n && c.pedidoId);
  if (aberta) return { texto: `Comanda ${n}: aberta · ${reais(aberta.total)}. OK abre a conta`, tom: "ok" };
  if (n < modos.comandaDe || n > modos.comandaAte) return { texto: `As comandas vão de ${modos.comandaDe} a ${modos.comandaAte}`, tom: "atencao" };
  return podeVender ? { texto: `Comanda ${n}: livre. OK abre a comanda`, tom: "ok" } : { texto: `Comanda ${n}: sem conta aberta para você ver`, tom: "atencao" };
}

/** "14:32": a hora em que a conta abriu, para reconhecer a minha entre as de balcão. */
const horaDe = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** "Dividida · 1 de 3": quantas partes da conta já fecharam. */
export function rotuloDaDivisao(divisao: { partes: number; concluidas: number }) {
  return `Dividida · ${divisao.concluidas} de ${divisao.partes}`;
}
