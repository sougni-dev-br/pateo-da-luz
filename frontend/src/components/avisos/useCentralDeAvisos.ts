import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Aviso } from "../../api/avisos";
import { getMe, type AppUser } from "../../api/client";
import { destinoDoLink, secoesComSelo, selosDaSecao, type TelaDoMenu } from "../../lib/avisos";
import type { NavGuardFn } from "../../lib/navigationGuard";
import { useAvisos } from "./useAvisos";

const acesso = (user: AppUser) => JSON.stringify([user.role, user.modulePermissions, user.menuPermissions]);

type Opcoes = {
  user: AppUser | null;
  setUser: Dispatch<SetStateAction<AppUser | null>>;
  /** false no modo de demonstração e antes de a sessão estar pronta. */
  ativo: boolean;
  telas: readonly TelaDoMenu[];
  /** Tela aberta agora, se o usuário tiver acesso a ela. */
  telaAtual: TelaDoMenu | null;
  caminho: string;
  podeVer: (telaId: string, user: AppUser) => boolean;
  guarda: MutableRefObject<NavGuardFn | null>;
  navegar: (caminho: string) => void;
};

/** Junta os avisos ao App: acesso atualizado, navegação, painel e selo "NOVO". */
export function useCentralDeAvisos(opcoes: Opcoes) {
  const { user, ativo, telas, telaAtual, caminho } = opcoes;
  const ultimas = useRef(opcoes);
  ultimas.current = opcoes;
  const [painel, setPainel] = useState<{ expandido: string | null } | null>(null);
  const acessoPendente = useRef<AppUser | null>(null);
  const abrindo = useRef(false);

  const aplicarAcesso = useCallback((novo: AppUser) => {
    acessoPendente.current = null;
    ultimas.current.setUser((atual) => {
      if (!atual || atual.id !== novo.id || acesso(atual) === acesso(novo)) return atual;
      return { ...novo, inactivityTimeoutMinutes: novo.inactivityTimeoutMinutes ?? atual.inactivityTimeoutMinutes };
    });
  }, []);

  const buscarAcesso = useCallback((opcoes?: { automatica: boolean }) => getMe(opcoes).catch(() => null), []);

  // Quem perde a tela que está usando só é redirecionado na próxima navegação: nada digitado se perde.
  const receberAcesso = useCallback((novo: AppUser) => {
    const { telaAtual: tela, podeVer } = ultimas.current;
    if (tela && !podeVer(tela.id, novo)) acessoPendente.current = novo;
    else aplicarAcesso(novo);
  }, [aplicarAcesso]);

  const aoChegarAviso = useCallback(() => {
    void buscarAcesso({ automatica: true }).then((novo) => {
      if (novo) receberAcesso(novo);
    });
  }, [buscarAcesso, receberAcesso]);

  useEffect(() => {
    if (acessoPendente.current) aplicarAcesso(acessoPendente.current);
  }, [aplicarAcesso, caminho]);

  const usuarioId = ativo && user && !user.mustChangePassword ? user.id : null;
  const avisos = useAvisos({ usuarioId, onAcessoMudou: aoChegarAviso });
  const { destaques, registrarExibicao, fecharToast, marcarLido, dispensarCriticos, selos, visitar } = avisos;

  useEffect(() => {
    if (!usuarioId) setPainel(null);
  }, [usuarioId]);

  const abrirPainel = useCallback((expandido: string | null = null) => setPainel({ expandido }), []);

  // O painel mostra tudo: destaque pendente, ou que chegue com ele aberto, não vira toast depois.
  useEffect(() => {
    if (!painel || destaques.length === 0) return;
    registrarExibicao(destaques.map((aviso) => aviso.id));
    fecharToast();
  }, [destaques, fecharToast, painel, registrarExibicao]);

  const fecharPainel = useCallback(() => setPainel(null), []);

  /** Abre o que o aviso indica; sem destino, mostra o texto inteiro no painel. */
  const abrir = useCallback(async (aviso: Aviso) => {
    const destino = destinoDoLink(aviso.link, ultimas.current.telas);
    if (!destino) {
      marcarLido(aviso);
      abrirPainel(aviso.id);
      return;
    }
    if (abrindo.current) return;
    abrindo.current = true;
    try {
      const origem = ultimas.current.caminho;
      // A tela de destino pode ter sido liberada agora há pouco.
      const novo = aviso.type === "ANNOUNCEMENT" ? null : await buscarAcesso();
      // Se o usuário foi a outro lugar enquanto o servidor respondia, não o arrancamos de lá.
      const { caminho: atual, guarda, navegar } = ultimas.current;
      if (atual !== origem) return;
      // O acesso ao destino pode ter sido retirado depois do aviso: fica o texto, sem redirecionamento.
      const tela = ultimas.current.telas.find((item) => item.path === destino);
      if (novo && tela && !ultimas.current.podeVer(tela.id, novo)) {
        receberAcesso(novo);
        fecharToast();
        marcarLido(aviso);
        abrirPainel(aviso.id);
        return;
      }
      // A guarda é consultada na hora de sair: vale o que foi digitado durante a espera.
      if (guarda.current && !guarda.current()) return;
      setPainel(null);
      fecharToast();
      if (novo) aplicarAcesso(novo);
      marcarLido(aviso);
      navegar(destino);
    } finally {
      abrindo.current = false;
    }
  }, [abrirPainel, aplicarAcesso, buscarAcesso, fecharToast, marcarLido, receberAcesso]);

  const verCriticos = useCallback(() => {
    const [primeiro, ...outros] = avisos.criticos;
    if (!primeiro) return;
    // O modal fecha já: não aceita segundo clique enquanto o destino carrega.
    dispensarCriticos();
    if (outros.length === 0) void abrir(primeiro);
    else abrirPainel();
  }, [abrir, abrirPainel, avisos.criticos, dispensarCriticos]);

  const selosVisitados = telaAtual ? selosDaSecao(telaAtual, selos, telas).join(",") : "";
  useEffect(() => {
    if (selosVisitados) visitar(selosVisitados.split(","));
  }, [selosVisitados, visitar]);

  const novosNoMenu = useMemo(() => secoesComSelo(selos, telas), [selos, telas]);

  return { avisos, painel, abrirPainel, fecharPainel, abrir, verCriticos, novosNoMenu };
}

export type CentralDeAvisos = ReturnType<typeof useCentralDeAvisos>;
