import { Component, type ReactNode } from "react";

import "./lousa.css";
import { recarregarSeOSiteResponder } from "./recarregarComSite";

const ESPERA_MS = 60_000;

/** `recarregar` devolve `false` quando ainda não deu para recarregar: aí tenta de novo. */
type Props = { children: ReactNode; recarregar?: () => unknown };

/** A TV não tem quem aperte F5: se a tela quebrar ou um pedaço não carregar, ela recarrega sozinha. */
export class RecarregaSeFalhar extends Component<Props, { falhou: boolean }> {
  state = { falhou: false };
  private espera: number | undefined;
  private desmontada = false;

  static getDerivedStateFromError() {
    return { falhou: true };
  }

  componentDidMount() {
    this.desmontada = false;
  }

  componentDidCatch() {
    this.agendar();
  }

  componentWillUnmount() {
    this.desmontada = true;
    window.clearTimeout(this.espera);
  }

  private agendar() {
    this.espera = window.setTimeout(async () => {
      const recarregar = this.props.recarregar ?? (() => recarregarSeOSiteResponder());
      if ((await recarregar()) === false && !this.desmontada) this.agendar();
    }, ESPERA_MS);
  }

  render() {
    if (!this.state.falhou) return this.props.children;
    return <main className="lousa"><p className="lousa-aviso" role="alert">Não foi possível abrir a lousa. Tentando de novo em 1 minuto…</p></main>;
  }
}
