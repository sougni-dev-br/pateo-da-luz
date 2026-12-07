import { useCallback, useEffect, useRef, useState } from "react";
import {
  contarNaoLidos, marcarAvisoComoLido, marcarAvisoComoVisto, marcarTodosOsAvisos, modulosComSelo,
  registrarVisitaAoModulo, type Aviso
} from "../../api/avisos";
import { tituloDaAba } from "../../lib/avisos";

export const INTERVALO_DE_CONSULTA_MS = 60_000;
// "focus" e "visibilitychange" disparam juntos ao voltar para a aba: uma consulta basta.
const FOLGA_ENTRE_CONSULTAS_MS = 2_000;

type Estado = {
  total: number;
  selos: string[];
  /** Avisos do modal aberto; vazio = nenhum modal. */
  criticos: Aviso[];
  /** Avisos do toast na tela; vazio = nenhum toast. */
  destaques: Aviso[];
  /** Muda quando chega aviso novo, para o painel aberto recarregar. */
  chegadas: number;
};

const VAZIO: Estado = { total: 0, selos: [], criticos: [], destaques: [], chegadas: 0 };

// Aviso nenhum justifica abrir um modal em cima de outro diálogo: espera o próximo foco.
const haOutroDialogo = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;

type Opcoes = {
  /** null enquanto não há sessão que possa receber avisos. */
  usuarioId: string | null;
  /** Chamado quando chega aviso depois da carga: o acesso pode ter mudado. */
  onAcessoMudou: () => void;
};

export function useAvisos({ usuarioId, onAcessoMudou }: Opcoes) {
  const [estado, setEstado] = useState<Estado>(VAZIO);
  const [dono, setDono] = useState(usuarioId);
  const aoMudarAcesso = useRef(onAcessoMudou);
  aoMudarAcesso.current = onAcessoMudou;
  const estadoAtual = useRef(estado);
  estadoAtual.current = estado;
  /** Cresce a cada ação do usuário: resposta pedida antes dela está velha. */
  const geracao = useRef(0);
  const jaMostrados = useRef(new Set<string>());
  const ultimoTotal = useRef<number | null>(null);
  /** Data do aviso mais novo já visto nesta sessão: só cresce. */
  const maisNovoVisto = useRef("");
  const reconsultar = useRef<() => void>(() => undefined);

  // Ajuste durante o render: nada do usuário anterior chega a aparecer para o próximo.
  if (dono !== usuarioId) {
    setDono(usuarioId);
    setEstado(VAZIO);
  }

  useEffect(() => {
    if (!usuarioId) return;
    let ativo = true;
    let emAndamento = false;
    let ultimaConsulta = 0;
    let relogio: number | undefined;
    jaMostrados.current = new Set();
    ultimoTotal.current = null;
    maisNovoVisto.current = "";

    // Só a carga e a volta do foco podem abrir o modal; a volta do relógio nunca interrompe quem está trabalhando.
    async function consultar(podeInterromper = false) {
      if (emAndamento) return;
      emAndamento = true;
      ultimaConsulta = Date.now();
      const pedidaNa = geracao.current;
      try {
        const [resumo, selos] = await Promise.all([
          contarNaoLidos(),
          modulosComSelo().then((resposta) => resposta.modulos).catch(() => null)
        ]);
        if (!ativo || pedidaNa !== geracao.current) return;
        const podeAbrirModal = podeInterromper && estadoAtual.current.criticos.length === 0 && !haOutroDialogo();
        const naoMostrado = (aviso: Aviso) => !jaMostrados.current.has(aviso.id);
        const criticos = podeAbrirModal ? resumo.criticos.filter(naoMostrado) : [];
        const destaques = resumo.destaques.filter(naoMostrado);
        [...criticos, ...destaques].forEach((aviso) => jaMostrados.current.add(aviso.id));
        const ultimoEm = resumo.ultimoEm ?? "";
        const temMaisNovo = ultimoEm > maisNovoVisto.current;
        const chegouAviso = ultimoTotal.current !== null
          && (resumo.total > ultimoTotal.current || temMaisNovo || destaques.length > 0);
        ultimoTotal.current = resumo.total;
        if (temMaisNovo) maisNovoVisto.current = ultimoEm;
        setEstado((anterior) => ({
          total: resumo.total,
          selos: selos ?? anterior.selos,
          criticos: criticos.length > 0 ? criticos : anterior.criticos,
          destaques: destaques.length > 0 ? [...anterior.destaques, ...destaques] : anterior.destaques,
          chegadas: anterior.chegadas + (chegouAviso ? 1 : 0)
        }));
        if (chegouAviso) aoMudarAcesso.current();
      } catch {
        // Consulta de fundo: sem rede, fica o último número e a próxima volta tenta de novo.
      } finally {
        emAndamento = false;
      }
    }

    function parar() {
      window.clearInterval(relogio);
      relogio = undefined;
    }

    function ligar() {
      parar();
      relogio = window.setInterval(() => void consultar(), INTERVALO_DE_CONSULTA_MS);
    }

    function aoVoltar() {
      if (document.visibilityState === "hidden") return parar();
      if (relogio === undefined) ligar();
      if (Date.now() - ultimaConsulta >= FOLGA_ENTRE_CONSULTAS_MS) void consultar(true);
    }

    reconsultar.current = () => void consultar();
    if (document.visibilityState !== "hidden") {
      void consultar(true);
      ligar();
    }
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      ativo = false;
      parar();
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [usuarioId]);

  const titulo = tituloDaAba(estado.total);
  // Fixo: a impressão também troca o título, e restaurar "o anterior" poderia devolver um contador velho.
  const tituloBase = useRef(document.title);
  useEffect(() => {
    if (!titulo) return;
    const base = tituloBase.current;
    document.title = titulo;
    return () => { document.title = base; };
  }, [titulo]);

  // A tela muda na hora; se o servidor recusar, a consulta seguinte repõe a verdade.
  const gravar = useCallback((chamada: Promise<unknown>) => {
    chamada.catch(() => reconsultar.current());
  }, []);

  const alterar = useCallback((muda: (anterior: Estado) => Estado) => {
    geracao.current += 1;
    setEstado((anterior) => {
      const proximo = muda(anterior);
      ultimoTotal.current = proximo.total;
      return proximo;
    });
  }, []);

  const marcarLido = useCallback((aviso: Aviso) => {
    if (aviso.readAt) return;
    jaMostrados.current.add(aviso.id);
    const outros = (lista: Aviso[]) => lista.filter((item) => item.id !== aviso.id);
    alterar((anterior) => ({
      ...anterior,
      total: Math.max(0, anterior.total - 1),
      criticos: outros(anterior.criticos),
      destaques: outros(anterior.destaques)
    }));
    gravar(marcarAvisoComoLido(aviso.id));
  }, [alterar, gravar]);

  const marcarTodos = useCallback(() => {
    alterar((anterior) => ({ ...anterior, total: 0, criticos: [], destaques: [] }));
    gravar(marcarTodosOsAvisos());
  }, [alterar, gravar]);

  /** O toast apareceu: o servidor não precisa oferecê-lo de novo. */
  const registrarExibicao = useCallback((ids: string[]) => {
    ids.forEach((id) => gravar(marcarAvisoComoVisto(id, false)));
  }, [gravar]);

  const fecharToast = useCallback(() => {
    setEstado((anterior) => ({ ...anterior, destaques: [] }));
  }, []);

  /** Fecha o modal: os avisos ficam vistos e continuam não lidos. */
  const dispensarCriticos = useCallback(() => {
    const abertos = estadoAtual.current.criticos;
    alterar((anterior) => ({ ...anterior, criticos: [] }));
    abertos.forEach((aviso) => gravar(marcarAvisoComoVisto(aviso.id, true)));
  }, [alterar, gravar]);

  const visitar = useCallback((chaves: string[]) => {
    if (chaves.length === 0) return;
    alterar((anterior) => ({ ...anterior, selos: anterior.selos.filter((chave) => !chaves.includes(chave)) }));
    // Sem reconsultar na falha: o selo voltaria na hora, geraria nova visita e assim sem parar.
    // A próxima volta do relógio repõe o selo e tenta de novo.
    chaves.forEach((chave) => { registrarVisitaAoModulo(chave).catch(() => undefined); });
  }, [alterar]);

  return { ...estado, marcarLido, marcarTodos, registrarExibicao, fecharToast, dispensarCriticos, visitar };
}

export type Avisos = ReturnType<typeof useAvisos>;
