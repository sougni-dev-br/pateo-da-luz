import { Component, type ReactNode } from "react";

import "./lousa.css";

const ESPERA_MS = 60_000;
const recarregarPagina = () => window.location.reload();

type Props = { children: ReactNode; recarregar?: () => void };

/** A TV não tem quem aperte F5: se a tela quebrar ou um pedaço não carregar, ela recarrega sozinha. */
export class RecarregaSeFalhar extends Component<Props, { falhou: boolean }> {
  state = { falhou: false };
  private espera: number | undefined;

  static getDerivedStateFromError() {
    return { falhou: true };
  }

  componentDidCatch() {
    this.espera = window.setTimeout(this.props.recarregar ?? recarregarPagina, ESPERA_MS);
  }

  componentWillUnmount() {
    window.clearTimeout(this.espera);
  }

  render() {
    if (!this.state.falhou) return this.props.children;
    return <main className="lousa"><p className="lousa-aviso" role="alert">Não foi possível abrir a lousa. Tentando de novo em 1 minuto…</p></main>;
  }
}
