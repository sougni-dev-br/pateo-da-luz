import { Download } from "lucide-react";
import { useState, type FormEvent } from "react";

import { pdvFiscal } from "../../../api/pdvFiscal";
import { Alert, Button } from "../../../design-system";
import { useAcao } from "../useAcao";

/** O mês anterior ao de hoje em Brasília (AAAA-MM): é o que o contador costuma pedir. */
export function mesAnterior(agora = new Date()): string {
  const [ano, mes] = agora.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).split("-").map(Number);
  return mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, "0")}`;
}

const MES_VALIDO = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Pacote do mês para o contador: o XML de cada NFC-e autorizada e as planilhas de notas e de números pulados. */
export function ExportacaoContador() {
  const [mes, setMes] = useState(mesAnterior);
  const [baixado, setBaixado] = useState<string | null>(null);
  const { ocupado, erro, rodar } = useAcao();

  async function baixar(e: FormEvent) {
    e.preventDefault();
    setBaixado(null);
    // download() não devolve nada: o true marca que chegou ao fim sem erro.
    if (await rodar(async () => { await pdvFiscal.baixarExportacao(mes); return true; })) setBaixado(mes);
  }

  return (
    <section className="pdv-cad" aria-labelledby="fiscal-exportacao">
      <div className="pdv-cad-topo"><h2 id="fiscal-exportacao">Exportação para o contador</h2></div>
      <p className="pdv-muted">
        Um arquivo .zip com o XML de cada nota autorizada no mês, a planilha de todas as notas (inclusive as recusadas e
        canceladas) e a dos números pulados, com o motivo. As notas de homologação vão numa pasta separada: não têm valor fiscal.
      </p>
      <p className="pdv-muted">O XML traz o CPF ou CNPJ inteiro de quem pediu: cada download fica registrado.</p>
      <form className="pdv-fiscal-exportacao" onSubmit={(e) => void baixar(e)} aria-label="Exportação do mês">
        <label className="pdv-campo">
          <span>Mês</span>
          <input type="month" required value={mes} max={new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 7)}
            onChange={(e) => { setMes(e.target.value); setBaixado(null); }} />
        </label>
        <Button type="submit" disabled={ocupado || !MES_VALIDO.test(mes)} leadingIcon={<Download size={15} aria-hidden />}>
          {ocupado ? "Gerando…" : "Baixar o pacote do mês"}
        </Button>
      </form>
      {erro && <Alert tone="error">{erro}</Alert>}
      {baixado && <Alert tone="success">Pacote de {baixado.slice(5)}/{baixado.slice(0, 4)} baixado (nfce-{baixado}.zip).</Alert>}
    </section>
  );
}
