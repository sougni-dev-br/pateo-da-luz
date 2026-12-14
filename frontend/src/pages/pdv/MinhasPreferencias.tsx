import { useCallback, useRef, useState } from "react";

import { pdv, type Preferencias } from "../../api/pdv";
import { Dialog } from "../../components/ui/Dialog";
import { Alert, Switch } from "../../design-system";
import { mensagemDe } from "./useAcao";

export const PREFERENCIAS_PADRAO: Preferencias = {
  mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: false,
};

/**
 * Preferências de quem está operando. `lidas` diz se a primeira leitura já terminou (bem ou mal): a tela espera por
 * ela para não piscar a grade inteira; se falhar, vale o padrão e a tela nunca trava por isso. Quem chama
 * `recarregar` é o mapa, a cada atualização. No aparelho compartilhado o mapa é remontado a cada troca de pessoa.
 */
export function usePreferencias() {
  const [prefs, setPrefs] = useState<Preferencias>(PREFERENCIAS_PADRAO);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [lidas, setLidas] = useState(false);
  // Cada salvamento muda a versão: uma leitura que começou antes dele chega velha e é descartada.
  const versao = useRef(0);

  const recarregar = useCallback(async () => {
    const inicio = versao.current;
    try {
      const doServidor = await pdv.preferencias();
      if (doServidor && versao.current === inicio) setPrefs({ ...PREFERENCIAS_PADRAO, ...doServidor });
    } catch {
      // Fica no que já estava: preferência é só aparência.
    } finally {
      setLidas(true);
    }
  }, []);

  const mudar = async (mudancas: Partial<Preferencias>) => {
    const antes = prefs;
    setPrefs({ ...prefs, ...mudancas });
    setErro(null);
    setSalvando(true);
    const minha = ++versao.current;
    try {
      const salvas = await pdv.salvarPreferencias(mudancas);
      if (versao.current === minha) setPrefs({ ...PREFERENCIAS_PADRAO, ...salvas });
    } catch (e) {
      if (versao.current === minha) setPrefs(antes);
      setErro(mensagemDe(e));
    } finally {
      setSalvando(false);
    }
  };

  /** Outra pessoa assumiu o aparelho: volta ao padrão até a leitura dela chegar. */
  const esquecer = useCallback(() => { versao.current += 1; setPrefs(PREFERENCIAS_PADRAO); setErro(null); }, []);

  return { prefs, mudar, erro, salvando, lidas, recarregar, esquecer };
}

type Props = { aberto: boolean; aoFechar: () => void } & ReturnType<typeof usePreferencias>;

const OPCOES: Array<{ chave: keyof Preferencias; titulo: string; explica: string }> = [
  { chave: "mostrarMesasLivres", titulo: "Mostrar as mesas livres no mapa", explica: "Escondidas, a mesa livre continua abrindo pelo número, no campo Mesa nº." },
  { chave: "permanecerNaMesa", titulo: "Permanecer na mesa após enviar o pedido", explica: "Desligado, a tela volta às mesas depois de lançar. No balcão continua na conta." },
  { chave: "exibirPosicaoNaMesa", titulo: "Exibir posição na mesa", explica: "Ao lançar, escolha o lugar de quem pediu. Ele sai na comanda de produção." },
];

export function DialogoDePreferencias({ aberto, aoFechar, prefs, mudar, erro, salvando }: Props) {
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()} title="Configurações" description="Valem para você, no ERP e em qualquer aparelho do PDV." size="sm">
      {OPCOES.map(({ chave, titulo, explica }) => (
        <div key={chave} className="pdv-preferencia">
          <div>
            <strong id={`pref-${chave}`}>{titulo}</strong>
            <p className="pdv-muted">{explica}</p>
          </div>
          <Switch checked={prefs[chave]} disabled={salvando} aria-labelledby={`pref-${chave}`}
            onChange={(ligado) => void mudar({ [chave]: ligado })} />
        </div>
      ))}
      {erro && <Alert tone="error">{erro}</Alert>}
    </Dialog>
  );
}
