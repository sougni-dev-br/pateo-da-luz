import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { DadosDoDanfe } from "../../api/pdv";
import { centavos, reais } from "../../lib/dinheiro";

// DANFE NFC-e em bobina de 80 mm, com os dados lidos do XML autorizado (o que a SEFAZ autorizou é o que sai impresso).
const CLASSE_IMPRIMINDO = "imprimindo-danfe";

const documento = (cnpj: string | null) =>
  cnpj && cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : cnpj ?? "";
const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "");
const quantidade = (q: string | null, unidade: string | null) => {
  const n = Number(q ?? "0");
  return `${n.toLocaleString("pt-BR", { maximumFractionDigits: 4 })} ${unidade ?? ""}`.trim();
};

export function FolhaDoDanfe({ danfe }: { danfe: DadosDoDanfe }) {
  const t = danfe.totais;
  const qr = danfe.qrCodeSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(danfe.qrCodeSvg)}` : null;
  return (
    <article className="pc-folha danfe">
      <header>
        <p className="pc-marca">{danfe.emitente.nomeFantasia || danfe.emitente.razaoSocial}</p>
        <p>{danfe.emitente.razaoSocial}</p>
        <p>CNPJ {documento(danfe.emitente.cnpj)} · IE {danfe.emitente.ie}</p>
        <p>{danfe.emitente.endereco}</p>
        <h1>DANFE NFC-e · Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</h1>
      </header>
      {danfe.avisoContingencia && <p className="danfe-aviso">{danfe.avisoContingencia.map((linha) => <span key={linha}>{linha}</span>)}</p>}
      {danfe.avisoHomologacao && <p className="danfe-aviso">{danfe.avisoHomologacao}</p>}
      <table>
        <tbody>
          {danfe.itens.map((item, indice) => (
            <tr key={`${item.codigo}-${indice}`}>
              <td>
                {item.descricao}
                <div className="pc-mod">{quantidade(item.quantidade, item.unidade)} × {reais(item.valorUnitario ?? "0")}</div>
              </td>
              <td className="pc-num">{reais(item.valor ?? "0")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="pc-totais">
        <div><dt>Qtde. total de itens</dt><dd>{danfe.itens.length}</dd></div>
        <div><dt>Valor total</dt><dd>{reais(t.produtos)}</dd></div>
        {centavos(t.desconto) > 0 && <div><dt>Desconto</dt><dd>− {reais(t.desconto)}</dd></div>}
        {centavos(t.outros) > 0 && <div><dt>Acréscimos</dt><dd>{reais(t.outros)}</dd></div>}
        <div className="pc-total"><dt>Valor a pagar</dt><dd>{reais(t.total)}</dd></div>
        {danfe.pagamentos.map((p, indice) => <div key={`${p.forma}-${indice}`}><dt>{p.forma}</dt><dd>{reais(p.valor)}</dd></div>)}
        {centavos(danfe.troco) > 0 && <div><dt>Troco</dt><dd>{reais(danfe.troco)}</dd></div>}
      </dl>
      <section className="danfe-consulta">
        <p>Consulte pela chave de acesso em</p>
        <p>{danfe.urlConsulta}</p>
        <p className="danfe-chave">{danfe.chaveEmGrupos}</p>
      </section>
      <p className="danfe-centro">{danfe.consumidor ? `CONSUMIDOR ${danfe.consumidor.tipo} ${danfe.consumidor.texto}` : "CONSUMIDOR NÃO IDENTIFICADO"}</p>
      <p className="danfe-centro">NFC-e nº {danfe.numero} · Série {danfe.serie} · {dataHora(danfe.emissao)}</p>
      {danfe.protocolo
        ? <p className="danfe-centro">Protocolo de autorização {danfe.protocolo} · {dataHora(danfe.autorizadaEm)}</p>
        : danfe.avisoContingencia && <p className="danfe-aviso">{danfe.avisoContingencia.map((linha) => <span key={linha}>{linha}</span>)}</p>}
      {qr && <img className="danfe-qr" src={qr} alt="QR Code de consulta da NFC-e" />}
      {centavos(t.tributosAproximados) > 0 && (
        <footer>Tributos totais incidentes (Lei Federal 12.741/2012): {reais(t.tributosAproximados)}</footer>
      )}
    </article>
  );
}

/** Mesmo padrão da pré-conta: portal fora da tela, classe no body só enquanto imprime. */
export function useImpressaoDoDanfe(): { imprimir: (danfe: DadosDoDanfe) => void; portal: ReactNode } {
  const [danfe, setDanfe] = useState<DadosDoDanfe | null>(null);

  useEffect(() => {
    if (!danfe) return;
    document.body.classList.add(CLASSE_IMPRIMINDO);
    const encerrar = () => {
      document.body.classList.remove(CLASSE_IMPRIMINDO);
      window.removeEventListener("afterprint", encerrar);
      setDanfe(null);
    };
    window.addEventListener("afterprint", encerrar);
    const modoImpressao = window.matchMedia?.("print");
    const aoMudarModo = (e: MediaQueryListEvent) => { if (!e.matches) encerrar(); };
    modoImpressao?.addEventListener?.("change", aoMudarModo);
    const quadro = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(quadro);
      window.removeEventListener("afterprint", encerrar);
      modoImpressao?.removeEventListener?.("change", aoMudarModo);
      document.body.classList.remove(CLASSE_IMPRIMINDO);
    };
  }, [danfe]);

  const imprimir = useCallback((proximo: DadosDoDanfe) => setDanfe(proximo), []);
  const portal = danfe ? createPortal(<div className="pc-raiz danfe-raiz"><FolhaDoDanfe danfe={danfe} /></div>, document.body) : null;
  return { imprimir, portal };
}
