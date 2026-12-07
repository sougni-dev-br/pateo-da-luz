import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../../api/client";
import { buscarClientePeloTelefone, type ClienteDoTelefone } from "../../api/reservations";
import { telefonePronto } from "./formato";
import { mensagemDe } from "./useCarga";

/** Espera a pessoa parar de digitar: o servidor limita quantas consultas cada usuário faz. */
const PAUSA_MS = 700;

type Cliente = NonNullable<ClienteDoTelefone["customer"]>;
type Consulta = { telefone: string; cliente: Cliente | null; erro: string | null; recusado: boolean };

export function useClientePeloTelefone(telefone: string) {
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [emCurso, setEmCurso] = useState<string | null>(null);
  const pedido = useRef<string | null>(null);

  const consultar = useCallback(async (numero: string) => {
    if (!telefonePronto(numero) || pedido.current === numero) return;
    pedido.current = numero;
    setEmCurso(numero);
    try {
      const { customer } = await buscarClientePeloTelefone(numero);
      if (pedido.current === numero) setConsulta({ telefone: numero, cliente: customer, erro: null, recusado: false });
    } catch (e) {
      if (pedido.current !== numero) return;
      pedido.current = null; // sair do campo de novo repete a consulta
      const recusado = e instanceof ApiError && e.status === 400;
      setConsulta({ telefone: numero, cliente: null, erro: mensagemDe(e, "Não consegui consultar o telefone."), recusado });
    } finally {
      setEmCurso((atual) => (atual === numero ? null : atual));
    }
  }, []);

  useEffect(() => {
    const espera = window.setTimeout(() => void consultar(telefone), PAUSA_MS);
    return () => window.clearTimeout(espera);
  }, [telefone, consultar]);

  const atual = consulta?.telefone === telefone ? consulta : null;
  return {
    cliente: atual?.cliente ?? null,
    erro: atual?.erro ?? null,
    /** Número recusado pelo servidor: salvar também falharia. */
    recusado: atual?.recusado ?? false,
    consultando: emCurso === telefone,
    novo: Boolean(atual && !atual.erro && !atual.cliente),
    consultarAgora: () => void consultar(telefone),
  };
}
