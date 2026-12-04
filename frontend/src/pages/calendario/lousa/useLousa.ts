import { useEffect, useState } from "react";

import type { CalendarBoard, CalendarBoardView } from "../../../api/client";

const INTERVALO_MS = 5 * 60_000;
const NOVA_TENTATIVA_MS = 60_000;
const PRAZO_MS = 30_000;

export type BuscarLousa = (visao: CalendarBoardView, sinal: AbortSignal) => Promise<CalendarBoard>;
type Estado = { visao: CalendarBoardView; dados: CalendarBoard | null; em: Date | null; falhou: boolean; recusado: number | null };

const semDados = (visao: CalendarBoardView): Estado => ({ visao, dados: null, em: null, falhou: false, recusado: null });
const situacaoDe = (erro: unknown) => (erro as { status?: number } | null)?.status;

/**
 * Busca a lousa e repete sozinha. Numa falha os dados antigos ficam (com aviso); num 401 ou 403
 * eles saem da tela e as tentativas param. Quando `dia` muda, busca na hora. `buscar` precisa ser estável.
 */
export function useLousa(buscar: BuscarLousa, visao: CalendarBoardView, dia: string) {
  const [estado, setEstado] = useState<Estado>(() => semDados(visao));
  useEffect(() => {
    let vale = true;
    let proxima: number | undefined;
    let emCurso: AbortController | null = null;
    const carregar = async () => {
      window.clearTimeout(proxima);
      emCurso?.abort();
      const pedido = new AbortController();
      emCurso = pedido;
      const prazo = window.setTimeout(() => pedido.abort(), PRAZO_MS);
      let espera = INTERVALO_MS;
      try {
        const dados = await buscar(visao, pedido.signal);
        if (!vale || emCurso !== pedido) return;
        setEstado({ visao, dados, em: new Date(), falhou: false, recusado: null });
      } catch (erro) {
        if (!vale || emCurso !== pedido) return;
        const status = situacaoDe(erro);
        if (status === 401 || status === 403) {
          setEstado({ ...semDados(visao), recusado: status });
          return;
        }
        setEstado((e) => ({ ...(e.visao === visao ? e : semDados(visao)), falhou: true }));
        espera = NOVA_TENTATIVA_MS;
      } finally {
        window.clearTimeout(prazo);
      }
      proxima = window.setTimeout(carregar, espera);
    };
    const voltouARede = () => void carregar();
    window.addEventListener("online", voltouARede);
    void carregar();
    return () => {
      vale = false;
      window.clearTimeout(proxima);
      emCurso?.abort();
      window.removeEventListener("online", voltouARede);
    };
  }, [buscar, visao, dia]);
  // Enquanto a visão nova não responde, nada da anterior fica na tela.
  return estado.visao === visao ? estado : { ...semDados(visao), recusado: estado.recusado };
}

/** O relógio da tela. */
export function useAgora(intervaloMs = 5_000) {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setAgora(new Date()), intervaloMs);
    return () => window.clearInterval(id);
  }, [intervaloMs]);
  return agora;
}
