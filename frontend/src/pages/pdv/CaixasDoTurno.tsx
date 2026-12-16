import { CheckCircle2, EyeOff, Printer, Wallet } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { FORMAS, ROTULO_FORMA, novoClientId, pdv, type CaixaDoTurno, type CaixasDoTurno as Lista, type Forma } from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import { centavos, emTexto, reais } from "../../lib/dinheiro";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "./PinDeSupervisor";
import { useImpressaoDoFechamento } from "./ImpressaoDoFechamento";
import { TecladoNumerico, teclarNoTexto } from "./TecladoNumerico";
import "./entrada.css";
import { useAcao } from "./useAcao";

/** Diferença ao vivo da contagem: contado − esperado, em centavos. Campo vazio ou inválido → null. */
export function diferencaDaContagem(esperado: string, contado: string): number | null {
  if (!contado.trim()) return null;
  const c = centavos(contado);
  return Number.isNaN(c) ? null : c - centavos(esperado);
}

export const tomDaDiferenca = (d: number | null) => (d === null ? "" : d === 0 ? "pdv-ok" : d > 0 ? "pdv-sobra" : "pdv-falta");

const SITUACAO: Record<CaixaDoTurno["status"], string> = { ABERTO: "aberto", ENTREGUE: "entregue, aguardando conferência", CONFERIDO: "conferido" };
const hora = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "");

const FUNDOS_RAPIDOS = [0, 50, 100, 200];
const VALORES_RAPIDOS = [50, 100, 200, 500];
const MOTIVOS_RAPIDOS = { SANGRIA: ["Depósito no cofre", "Pagamento a fornecedor", "Excesso na gaveta"], SUPRIMENTO: ["Reforço de troco", "Moedas"] } as const;

/**
 * Campo de valor do caixa. No aparelho (`comTeclado`) ganha valores de um toque e o teclado grande; o que os atalhos
 * fazem é só preencher o campo, e o valor continua passando pelas mesmas conferências de sempre.
 */
function ValorComTeclado({ rotulo, valor, aoMudar, comTeclado, rapidos, desabilitado }: {
  rotulo: string; valor: string; aoMudar: (atualizar: (atual: string) => string) => void; comTeclado: boolean; rapidos: readonly number[]; desabilitado: boolean;
}) {
  return (
    <div className={comTeclado ? "pdv-valor-com-teclado" : undefined}>
      <TextField label={rotulo} inputMode={comTeclado ? "none" : "decimal"} value={valor} onChange={(e) => { const texto = e.target.value; aoMudar(() => texto); }} placeholder="0,00" />
      {comTeclado && (
        <>
          <div className="pdv-valores-rapidos" role="group" aria-label={`Valores rápidos: ${rotulo}`}>
            {rapidos.map((v) => (
              <button key={v} type="button" aria-pressed={valor === String(v)} disabled={desabilitado} onClick={() => aoMudar(() => String(v))}>R$ {v}</button>
            ))}
          </div>
          <TecladoNumerico rotulo={rotulo} comVirgula desabilitado={desabilitado}
            aoTeclar={(t) => aoMudar((atual) => teclarNoTexto(atual, t, { decimal: true }))}
            aoApagar={() => aoMudar((atual) => atual.slice(0, -1))} aoLimpar={() => aoMudar(() => "")} />
        </>
      )}
    </div>
  );
}

type Props = {
  lista: Lista;
  /** Quem está usando a tela (no aparelho, quem se identificou). */
  euId: string | null;
  /** "pdv-turno" criar: abrir o próprio caixa e entregar. */
  podeEntregar: boolean;
  /** No aparelho: a conferência pede a senha do PDV de quem confere. */
  pedeSenha?: boolean;
  aoMudar: () => void;
  /** A tela de fechamento não abre caixa novo. */
  semAbrirCaixa?: boolean;
};

/** Os caixas do turno: cada um com a ação que cabe a quem está vendo (entregar às cegas ou conferir). */
export function CaixasDoTurno({ lista, euId, podeEntregar, pedeSenha = false, aoMudar, semAbrirCaixa = false }: Props) {
  const { turno, caixas, podeConferir } = lista;
  const semMeuCaixa = !semAbrirCaixa && turno.modoCaixa === "POR_PESSOA" && turno.status === "ABERTO" && podeEntregar && !caixas.some((c) => c.meu);
  return (
    <section className="pdv-cartao" aria-labelledby="pdv-caixas-titulo">
      <h2 id="pdv-caixas-titulo"><Wallet size={16} aria-hidden /> Caixas</h2>
      {semMeuCaixa && <AbrirMeuCaixa turnoId={turno.id} aoAbrir={aoMudar} comTeclado={pedeSenha} />}
      {caixas.length === 0 && !semMeuCaixa && (
        <p className="pdv-muted">{turno.modoCaixa === "POR_PESSOA" ? "Ninguém abriu caixa neste turno ainda." : "Nenhum caixa neste turno."}</p>
      )}
      <ul className="pdv-caixas">
        {caixas.map((c) => (
          <li key={c.id} className={`pdv-caixa pdv-caixa-${c.status.toLowerCase()}`}>
            <div className="pdv-caixa-topo">
              <strong>{c.nome}</strong>
              <span className="pdv-muted">
                {SITUACAO[c.status]} · fundo {reais(c.fundoTroco)}
                {c.responsavel && c.modo === "FIXO" ? ` · aberto por ${c.responsavel}` : ""}
                {c.entreguePor ? ` · entregue por ${c.entreguePor} às ${hora(c.entregueEm)}` : ""}
                {c.conferidoPor ? ` · conferido por ${c.conferidoPor} às ${hora(c.conferidoEm)}` : ""}
                {c.conferenciaPropria ? " (o próprio responsável)" : ""}
              </span>
            </div>
            <AcaoDoCaixa caixa={c} turno={turno} turnoVendendo={turno.status === "ABERTO"} euId={euId} podeConferir={podeConferir} podeEntregar={podeEntregar} pedeSenha={pedeSenha} aoMudar={aoMudar} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type PropsDaAcao = { caixa: CaixaDoTurno; turno: Lista["turno"]; turnoVendendo: boolean; euId: string | null; podeConferir: boolean; podeEntregar: boolean; pedeSenha: boolean; aoMudar: () => void };
function AcaoDoCaixa({ caixa, turno, turnoVendendo, euId, podeConferir, podeEntregar, pedeSenha, aoMudar }: PropsDaAcao) {
  if (caixa.status === "ABERTO") {
    // A gaveta do ponto só é entregue depois de encerrar as vendas: entregar antes prenderia as contas do salão.
    if (caixa.modo === "FIXO" && turnoVendendo) return podeEntregar ? <p className="pdv-muted">A contagem deste caixa é feita depois de encerrar as vendas do turno.</p> : null;
    // Por pessoa: só o responsável entrega (ou quem confere, se ele não puder). Fixo: quem tem a permissão.
    const pode = podeEntregar && (caixa.modo === "FIXO" || caixa.meu || podeConferir);
    return pode ? <EntregaAsCegas caixa={caixa} aoEntregar={aoMudar} comTeclado={pedeSenha} /> : null;
  }
  if (!caixa.conferencia) {
    return <p className="pdv-muted"><EyeOff size={14} aria-hidden /> O esperado e a diferença aparecem só para quem confere.</p>;
  }
  if (caixa.status === "ENTREGUE") {
    // A loja deixa quem abriu conferir o próprio caixa; o servidor decide, a tela só segue.
    if (caixa.confiroOProprio) return (
      <>
        <Alert tone="info">Você abriu este caixa e vai conferir o próprio. O fechamento fica marcado assim.</Alert>
        <Conferencia caixa={caixa} pedeSenha={pedeSenha} aoConferir={aoMudar} />
      </>
    );
    if (caixa.entreguePorId === euId) return <Alert tone="info">Você entregou este caixa: outra pessoa confere.</Alert>;
    if (caixa.modo === "POR_PESSOA" && caixa.responsavelId === euId) return <Alert tone="info">Este caixa é seu: outra pessoa confere.</Alert>;
    return <Conferencia caixa={caixa} pedeSenha={pedeSenha} aoConferir={aoMudar} />;
  }
  return <ResultadoDaConferencia caixa={caixa} turno={turno} />;
}

function AbrirMeuCaixa({ turnoId, aoAbrir, comTeclado = false }: { turnoId: string; aoAbrir: () => void; comTeclado?: boolean }) {
  const [fundo, setFundo] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();
  async function abrir(e: FormEvent) {
    e.preventDefault();
    const c = centavos(fundo || "0");
    if (Number.isNaN(c) || c < 0) return setErro("Informe o fundo de troco em reais, por exemplo 100,00.");
    const ok = await rodar(() => pdv.abrirMeuCaixa(turnoId, emTexto(c)));
    if (ok) aoAbrir();
  }
  return (
    <form className="pdv-form pdv-caixa-novo" onSubmit={abrir} aria-label="Abrir o meu caixa">
      <p>Neste turno cada pessoa abre o próprio caixa. Só recebe pagamento quem tem caixa aberto.</p>
      <ValorComTeclado rotulo="Fundo de troco do meu caixa (R$)" valor={fundo} aoMudar={setFundo} comTeclado={comTeclado} rapidos={FUNDOS_RAPIDOS} desabilitado={ocupado} />
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={ocupado}>{ocupado ? "Abrindo…" : "Abrir o meu caixa"}</Button>
    </form>
  );
}

/** Contagem às cegas: quem entrega nunca vê o esperado. Forma em branco vale zero. */
function EntregaAsCegas({ caixa, aoEntregar, comTeclado = false }: { caixa: CaixaDoTurno; aoEntregar: () => void; comTeclado?: boolean }) {
  const [aberta, setAberta] = useState(false);
  // O teclado da tela preenche a forma em foco; "próxima forma" passa para a seguinte e a última revisa a contagem.
  const [foco, setFoco] = useState<Forma>("DINHEIRO");
  const formulario = useRef<HTMLFormElement>(null);
  const [contado, setContado] = useState<Partial<Record<Forma, string>>>({});
  const [observacao, setObservacao] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();

  if (!aberta) return <Button size="sm" onClick={() => setAberta(true)}>Contar e entregar</Button>;

  async function entregar(e: FormEvent) {
    e.preventDefault();
    if (!(contado.DINHEIRO ?? "").trim()) return setErro("Informe o dinheiro da gaveta (0 se não houver).");
    const invalida = FORMAS.find((f) => (contado[f] ?? "").trim() && Number.isNaN(centavos(contado[f]!)));
    if (invalida) return setErro(`Valor inválido em ${ROTULO_FORMA[invalida]}.`);
    if (!confirmando) return setConfirmando(true);
    const contagens = FORMAS.filter((f) => (contado[f] ?? "").trim()).map((f) => ({ forma: f, contado: emTexto(centavos(contado[f]!)) }));
    const ok = await rodar(() => pdv.entregarCaixa(caixa.id, contagens, observacao.trim() || undefined));
    if (ok) aoEntregar();
  }

  const teclar = (mudar: (atual: string) => string) => setContado((atual) => ({ ...atual, [foco]: mudar(atual[foco] ?? "") }));
  const ultima = FORMAS.indexOf(foco) === FORMAS.length - 1;
  const seguir = () => {
    if (ultima) return formulario.current?.requestSubmit();
    formulario.current?.querySelectorAll<HTMLInputElement>(".pdv-contagem input")[FORMAS.indexOf(foco) + 1]?.focus();
  };

  return (
    <form ref={formulario} className="pdv-form" onSubmit={entregar} aria-label={`Entregar ${caixa.nome}`}>
      <p className="pdv-muted">Conte a gaveta e os comprovantes de cada forma. O esperado não aparece aqui: quem confere compara depois.</p>
      <div className={comTeclado && !confirmando ? "pdv-contagem-com-teclado" : undefined}>
        <div className="pdv-contagem">
          {FORMAS.map((f) => (
            <TextField key={f} label={`${ROTULO_FORMA[f]} (R$)`} inputMode={comTeclado ? "none" : "decimal"} value={contado[f] ?? ""} placeholder={f === "DINHEIRO" ? "obrigatório" : "em branco = 0"}
              autoFocus={comTeclado && f === "DINHEIRO"} onFocus={() => setFoco(f)}
              onChange={(e) => setContado((atual) => ({ ...atual, [f]: e.target.value }))} />
          ))}
        </div>
        {comTeclado && !confirmando && (
          <TecladoNumerico rotulo={`valor de ${ROTULO_FORMA[foco]}`} comVirgula desabilitado={ocupado}
            aoTeclar={(t) => teclar((atual) => teclarNoTexto(atual, t, { decimal: true }))}
            aoApagar={() => teclar((atual) => atual.slice(0, -1))} aoLimpar={() => teclar(() => "")}
            aoConfirmar={seguir} textoDoOk={ultima ? "Concluir contagem" : "Próxima forma"} />
        )}
      </div>
      <TextField label="Observação (opcional)" value={observacao} maxLength={300} onChange={(e) => setObservacao(e.target.value)} />
      {erro && <Alert tone="error">{erro}</Alert>}
      {confirmando && <Alert tone="warning" title={`Entregar ${caixa.nome}?`}>Depois disso ele não recebe mais pagamentos e a contagem não muda.</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={() => (confirmando ? setConfirmando(false) : setAberta(false))}>{confirmando ? "Voltar à contagem" : "Cancelar"}</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Entregando…" : confirmando ? "Sim, entregar o caixa" : "Entregar o caixa"}</Button>
      </div>
    </form>
  );
}

/** Quem confere vê esperado, contado e diferença; pode recontar uma forma e justifica qualquer diferença. */
function Conferencia({ caixa, pedeSenha, aoConferir }: { caixa: CaixaDoTurno; pedeSenha: boolean; aoConferir: () => void }) {
  const conferencia = caixa.conferencia!;
  const [recontado, setRecontado] = useState<Partial<Record<Forma, string>>>({});
  const [justificativa, setJustificativa] = useState("");
  const [senha, setSenha] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();

  const linhas = conferencia.contagens.map((c) => {
    const valor = (recontado[c.forma] ?? "").trim() ? recontado[c.forma]! : c.contado;
    return { ...c, diferenca: diferencaDaContagem(c.esperado, valor) };
  });
  const total = linhas.reduce((s, l) => s + (l.diferenca ?? 0), 0);
  const acima = conferencia.movimentos.filter((m) => m.acimaDoEsperado);
  // Recontagem diferente do entregue também se justifica (mesmo que bata com o esperado).
  const recontagemMudou = conferencia.contagens.some((c) => {
    const texto = (recontado[c.forma] ?? "").trim();
    return texto !== "" && centavos(texto) !== centavos(c.contado);
  });
  const precisaJustificar = linhas.some((l) => l.diferenca !== 0) || recontagemMudou || acima.length > 0;

  async function conferir(e: FormEvent) {
    e.preventDefault();
    const invalida = conferencia.contagens.find((c) => (recontado[c.forma] ?? "").trim() && Number.isNaN(centavos(recontado[c.forma]!)));
    if (invalida) return setErro(`Valor inválido em ${ROTULO_FORMA[invalida.forma]}.`);
    if (precisaJustificar && justificativa.trim().length < 3) return setErro("Escreva a justificativa da diferença.");
    if (pedeSenha && !/^\d{6}$/.test(senha)) return setErro("Digite a sua senha do PDV (6 dígitos).");
    const recontagens = conferencia.contagens.filter((c) => (recontado[c.forma] ?? "").trim()).map((c) => ({ forma: c.forma, contado: emTexto(centavos(recontado[c.forma]!)) }));
    const ok = await rodar(() => pdv.conferirCaixa(caixa.id, recontagens, justificativa.trim() || undefined, pedeSenha ? senha : undefined));
    setSenha("");
    if (ok) aoConferir();
  }

  return (
    <form className="pdv-form" onSubmit={conferir} aria-label={`Conferir ${caixa.nome}`}>
      <div className="pdv-tabela-rolavel">
      <table className="pdv-tabela-conferencia">
        <thead><tr><th>Forma</th><th>Esperado</th><th>Entregue</th><th>Recontagem</th><th>Diferença</th></tr></thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.forma}>
              <th scope="row">{ROTULO_FORMA[l.forma]}</th>
              <td data-rotulo="Esperado">{reais(l.esperado)}</td>
              <td data-rotulo="Entregue">{reais(l.contado)}</td>
              <td data-rotulo="Recontagem">
                <input className="pdv-recontagem" aria-label={`Recontagem de ${ROTULO_FORMA[l.forma]}`} inputMode="decimal" placeholder="—"
                  value={recontado[l.forma] ?? ""} onChange={(e) => setRecontado((atual) => ({ ...atual, [l.forma]: e.target.value }))} />
              </td>
              <td data-rotulo="Diferença" className={tomDaDiferenca(l.diferenca)}>{l.diferenca === null ? "—" : `${l.diferenca > 0 ? "+" : ""}${reais(l.diferenca)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <p className={`pdv-diferenca-total ${tomDaDiferenca(total)}`}>Diferença total: <strong className={tomDaDiferenca(total)}>{reais(total)}</strong></p>
      {acima.length > 0 && <Alert tone="warning">Houve {acima.length === 1 ? "uma sangria" : `${acima.length} sangrias`} acima do dinheiro esperado na gaveta. Confira com quem fez.</Alert>}
      <TextField label={precisaJustificar ? "Justificativa (obrigatória)" : "Justificativa (opcional)"} value={justificativa} maxLength={500} onChange={(e) => setJustificativa(e.target.value)} />
      {pedeSenha && (
        <TextField label="Sua senha do PDV" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={senha}
          onChange={(e) => setSenha(e.target.value.replace(/\D/g, ""))} hint="Quem confere confirma com a própria senha." />
      )}
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={ocupado}><CheckCircle2 size={16} aria-hidden /> {ocupado ? "Conferindo…" : "Confirmar conferência"}</Button>
    </form>
  );
}

function ResultadoDaConferencia({ caixa, turno }: { caixa: CaixaDoTurno; turno: Lista["turno"] }) {
  const { contagens } = caixa.conferencia!;
  const impressao = useImpressaoDoFechamento();
  return (
    <>
      <ul className="pdv-lista-simples">
        {contagens.map((c) => (
          <li key={c.forma}>
            <span>{ROTULO_FORMA[c.forma]}: esperado {reais(c.esperado)}, contado {reais(c.contadoConferencia ?? c.contado)}{c.contadoConferencia ? ` (recontado; entregue ${reais(c.contado)})` : ""}</span>
            <strong className={tomDaDiferenca(centavos(c.diferenca))}>{reais(c.diferenca)}</strong>
          </li>
        ))}
      </ul>
      {caixa.justificativaDiferenca && <p className="pdv-muted">Justificativa: {caixa.justificativaDiferenca}</p>}
      <Button size="sm" variant="secondary" onClick={() => impressao.imprimir({ turno, caixa })}><Printer size={16} aria-hidden /> Imprimir fechamento</Button>
      {impressao.portal}
    </>
  );
}

/** Sangria ou suprimento num caixa aberto. Usado no ERP e no aparelho. */
export function Movimento({ turnoId, caixas, aoSalvar, noAparelho = false, identificando = false }: { turnoId: string; caixas: Lista; aoSalvar: () => void; noAparelho?: boolean; identificando?: boolean }) {
  const regra = caixas.sangria ?? { ativa: true, senha: "NUNCA" as const, semSenhaAte: "0" };
  const [autorizacao, setAutorizacao] = useState<PedidoDeAutorizacao | null>(null);
  // Por pessoa: o próprio caixa (quem confere pode lançar em qualquer um). Fixo: qualquer caixa aberto.
  const opcoes = caixas.caixas.filter((c) => c.status === "ABERTO" && (c.modo === "FIXO" || c.meu || caixas.podeConferir));
  const [escolhido, setEscolhido] = useState("");
  // A lista muda (caixa aberto ou entregue): vale o escolhido enquanto ele estiver entre as opções, senão o primeiro.
  const caixaId = opcoes.some((c) => c.id === escolhido) ? escolhido : opcoes[0]?.id ?? "";
  const [escolhaDeTipo, setTipo] = useState<"SANGRIA" | "SUPRIMENTO">("SANGRIA");
  const tipo = regra.ativa ? escolhaDeTipo : "SUPRIMENTO";
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  // Mesmo clientId até dar certo: tentar de novo depois de erro de rede não registra duas sangrias.
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const c = centavos(valor);
    if (Number.isNaN(c) || c <= 0) return setErro("Informe o valor em reais, por exemplo 100,00.");
    if (motivo.trim().length < 3) return setErro("Informe o motivo.");
    if (!caixaId) return setErro("Escolha o caixa.");
    const limpar = () => { setValor(""); setMotivo(""); setClientId(novoClientId()); aoSalvar(); };
    const pedeSenha = tipo === "SANGRIA" && (regra.senha === "SEMPRE" || (regra.senha === "ACIMA_DO_VALOR" && c > centavos(regra.semSenhaAte)));
    if (pedeSenha) {
      setErro(null);
      return setAutorizacao({
        titulo: "Autorizar sangria",
        resumo: `Sangria de ${reais(c)}: ${motivo.trim()}`,
        executar: async (quem) => {
          try {
            await pdv.movimento(clientId, turnoId, tipo, emTexto(c), motivo.trim(), caixaId, quem);
          } catch (falha) {
            return falha instanceof Error ? falha.message : "Não foi possível registrar a sangria.";
          }
          limpar();
          return null;
        },
      });
    }
    const ok = await rodar(() => pdv.movimento(clientId, turnoId, tipo, emTexto(c), motivo.trim(), caixaId));
    if (ok !== null) limpar();
  }

  if (opcoes.length === 0) return null;
  const centavosDoValor = centavos(valor);
  const acao = tipo === "SANGRIA" ? "sangria" : "suprimento";
  const textoDoBotao = !noAparelho ? "Registrar"
    : `Registrar ${acao}${Number.isNaN(centavosDoValor) || centavosDoValor <= 0 ? "" : ` de ${reais(centavosDoValor)}`}`;
  return (
    <>
    <form className="pdv-cartao pdv-form" onSubmit={salvar} aria-labelledby="pdv-mov-titulo">
      <h2 id="pdv-mov-titulo">{regra.ativa ? "Sangria ou suprimento" : "Suprimento"}</h2>
      {opcoes.length > 1 && (
        <label className="pdv-campo">
          <span>Caixa</span>
          <select value={caixaId} onChange={(e) => setEscolhido(e.target.value)}>
            {opcoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
      )}
      <fieldset className="pdv-segmentos">
        <legend>Tipo</legend>
        {regra.ativa && <label className={tipo === "SANGRIA" ? "ativo" : ""}><input type="radio" name="pdv-mov" checked={tipo === "SANGRIA"} onChange={() => setTipo("SANGRIA")} /> Sangria (tira)</label>}
        <label className={tipo === "SUPRIMENTO" ? "ativo" : ""}><input type="radio" name="pdv-mov" checked={tipo === "SUPRIMENTO"} onChange={() => setTipo("SUPRIMENTO")} /> Suprimento (põe)</label>
      </fieldset>
      <ValorComTeclado rotulo="Valor (R$)" valor={valor} aoMudar={setValor} comTeclado={noAparelho} rapidos={VALORES_RAPIDOS} desabilitado={ocupado} />
      {noAparelho && (
        <div className="pdv-valores-rapidos pdv-motivos-rapidos" role="group" aria-label="Motivos rápidos">
          {MOTIVOS_RAPIDOS[tipo].map((m) => <button key={m} type="button" aria-pressed={motivo === m} onClick={() => setMotivo(m)}>{m}</button>)}
        </div>
      )}
      <TextField label="Motivo" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: depósito no cofre" />
      {erro && <Alert tone="error">{erro}</Alert>}
      <Button type="submit" disabled={ocupado}>{textoDoBotao}</Button>
    </form>
    <PinDeSupervisor pedido={autorizacao} aoFechar={() => setAutorizacao(null)} oculto={identificando} />
    </>
  );
}
