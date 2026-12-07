import { Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import type { CalendarItem, CalendarLayer, CalendarView } from "../../api/client";
import { Button } from "../../design-system";
import { diaEMes, fontesEm, horaNoDia, NOME_DO_PORTE, nomeDoDia, resumoDoDia, rotuloDaData } from "./logica";
import { tituloDaSemana } from "./visoes";

const CLASSE = "imprimindo-calendario";

/** Papel na parede: prazos (cobrança) não vão, e a reserva sai só com tipo e pessoas, sem o nome do cliente. */
function noPapel(i: CalendarItem): string | null {
  if (i.origem === "prazos") return null;
  if (i.origem === "reservas") return i.titulo.split(" · ").slice(-2).join(" · ");
  return i.titulo;
}
type Props = { visao: CalendarView; dias: string[]; escondidas: CalendarLayer[] };

function DiaNoPapel({ visao, data, escondidas }: Omit<Props, "dias"> & { data: string }) {
  const resumo = resumoDoDia(visao, data, escondidas);
  const { datas, folgas, porte } = resumo;
  // O papel fica na parede: anotação de grupo ou "só eu" não vai.
  const itens = resumo.itens
    .filter((i) => !i.visibilidade || i.visibilidade === "PUBLICA")
    .flatMap((i) => {
      const titulo = noPapel(i);
      return titulo === null ? [] : [{ ...i, titulo }];
    });
  return (
    <section>
      <h2>{nomeDoDia(data)}<br />{diaEMes(data)}</h2>
      {datas.map((d) => <p key={d.id} className="cal-impressao-data">{rotuloDaData(d)}</p>)}
      {porte && <p className="cal-impressao-porte">Buffet {NOME_DO_PORTE[porte]}</p>}
      {itens.length > 0 && (
        <ul>
          {itens.map((i) => {
            const hora = horaNoDia(i, data).texto;
            return <li key={i.id} style={{ borderLeftColor: i.cor }}>{hora && <strong>{hora} </strong>}<span>{i.titulo}</span></li>;
          })}
        </ul>
      )}
      {folgas.length > 0 && (
        <>
          <h3>Fora da escala</h3>
          <ul>{folgas.map((f) => <li key={f.id}>{f.titulo}</li>)}</ul>
        </>
      )}
    </section>
  );
}

/** A semana numa folha A4 deitada, como a lousa. Alertas e previsão são de gestão e não vão ao papel. */
function Folha({ visao, dias, escondidas }: Props) {
  const comErro = fontesEm(visao.fontes, "erro");
  const agora = new Date();
  return (
    <div className="cal-impressao">
      <h1>Calendário · {tituloDaSemana(dias)}</h1>
      <div className="cal-impressao-dias">
        {dias.map((data) => <DiaNoPapel key={data} visao={visao} data={data} escondidas={escondidas} />)}
      </div>
      <p className="cal-impressao-rodape">
        Impresso em {agora.toLocaleDateString("pt-BR")} às {agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.
        {comErro && ` Não carregou: ${comErro}.`}
      </p>
    </div>
  );
}

export function ImprimirSemana(props: Props) {
  // Conta os pedidos: se o navegador não avisar que terminou, o próximo clique recomeça do zero.
  const [pedido, setPedido] = useState(0);
  useEffect(() => {
    if (!pedido) return undefined;
    // O @page entra só durante a impressão, para não mudar o papel das outras telas.
    const pagina = document.createElement("style");
    pagina.textContent = "@page { size: A4 landscape; margin: 8mm; }";
    document.head.appendChild(pagina);
    document.body.classList.add(CLASSE);
    const terminou = () => setPedido(0);
    window.addEventListener("afterprint", terminou);
    // Alguns navegadores de celular não disparam afterprint: sair do modo de impressão também encerra.
    const modoImpressao = window.matchMedia?.("print");
    const mudouDeModo = (e: MediaQueryListEvent) => { if (!e.matches) terminou(); };
    modoImpressao?.addEventListener?.("change", mudouDeModo);
    // Um quadro depois, para a folha já estar desenhada quando a janela de impressão abrir.
    const quadro = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(quadro);
      window.removeEventListener("afterprint", terminou);
      modoImpressao?.removeEventListener?.("change", mudouDeModo);
      document.body.classList.remove(CLASSE);
      pagina.remove();
    };
  }, [pedido]);
  return (
    <>
      <Button size="sm" variant="secondary" leadingIcon={<Printer size={16} />} onClick={() => setPedido((n) => n + 1)}>Imprimir semana</Button>
      {pedido > 0 && createPortal(<Folha {...props} />, document.body)}
    </>
  );
}
