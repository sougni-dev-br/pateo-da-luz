import { ModalCritico } from "./ModalCritico";
import { PainelDeAvisos } from "./PainelDeAvisos";
import { ToastDeAviso } from "./ToastDeAviso";
import type { CentralDeAvisos } from "./useCentralDeAvisos";

type Props = {
  central: CentralDeAvisos;
  /** true enquanto o aviso de inatividade está na frente: nada concorre com ele. */
  suspenso: boolean;
};

/** Painel, modal e toast: no máximo um de cada, e o toast só quando não há os outros dois. */
export function AvisosNaTela({ central, suspenso }: Props) {
  const { avisos, painel, abrirPainel, fecharPainel, abrir, verCriticos } = central;
  if (suspenso) return null;
  const haModal = avisos.criticos.length > 0 && !painel;
  return (
    <>
      {painel && (
        <PainelDeAvisos
          total={avisos.total}
          chegadas={avisos.chegadas}
          expandidoInicial={painel.expandido}
          onFechar={fecharPainel}
          onAbrir={(aviso) => void abrir(aviso)}
          onLido={avisos.marcarLido}
          onMarcarTodos={avisos.marcarTodos}
        />
      )}
      {haModal && <ModalCritico avisos={avisos.criticos} onVerAgora={verCriticos} onDepois={avisos.dispensarCriticos} />}
      {!painel && !haModal && avisos.destaques.length > 0 && (
        <ToastDeAviso
          avisos={avisos.destaques}
          onExibido={avisos.registrarExibicao}
          onAbrir={(aviso) => void abrir(aviso)}
          onAbrirPainel={() => abrirPainel()}
          onFechar={avisos.fecharToast}
        />
      )}
    </>
  );
}
