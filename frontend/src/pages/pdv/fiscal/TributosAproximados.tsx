import { FileUp } from "lucide-react";
import { useState, type FormEvent } from "react";

import { pdvFiscal, type VersaoDosTributos } from "../../../api/pdvFiscal";
import { Alert, Button } from "../../../design-system";
import { useAcao } from "../useAcao";
import { emPedacos, lerTabelaIbpt } from "./ibpt";

const dataBr = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** O arquivo do IBPT vem em ISO-8859-1; lido como UTF-8, os acentos da descrição viram lixo (o que importa são os números). */
const lerTexto = (arquivo: File) => arquivo.arrayBuffer().then((b) => new TextDecoder("iso-8859-1").decode(b));

type Props = { versao: VersaoDosTributos | null; podeAdministrar: boolean; aoImportar: () => void };

/** Tabela de tributos aproximados (Lei 12.741/2012): a nota mostra quanto do preço é imposto, por NCM. */
export function TributosAproximados({ versao, podeAdministrar, aoImportar }: Props) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [progresso, setProgresso] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  // Trocar a chave recria o campo de arquivo: depois de importar ele volta vazio, sem nome velho na tela.
  const [campoArquivo, setCampoArquivo] = useState(0);
  const { ocupado, erro, setErro, rodar } = useAcao();

  async function importar(e: FormEvent) {
    e.preventDefault();
    if (!arquivo) return setErro("Escolha o arquivo do IBPT (.csv) de SP.");
    setResultado(null);
    await rodar(async () => {
      const tabela = lerTabelaIbpt(await lerTexto(arquivo));
      const pedacos = emPedacos(tabela);
      let inseridas = 0;
      for (const [i, pedaco] of pedacos.entries()) {
        setProgresso(`Enviando parte ${i + 1} de ${pedacos.length}…`);
        inseridas += (await pdvFiscal.importarTributos(pedaco)).inseridas;
      }
      setResultado(`Tabela ${tabela.versao} importada: ${tabela.linhas.length} NCM no arquivo, ${inseridas} nova(s).`);
      setArquivo(null);
      setCampoArquivo((n) => n + 1);
      aoImportar();
    });
    setProgresso(null);
  }

  return (
    <section className="pdv-cartao pdv-form" aria-labelledby="fiscal-tributos">
      <h2 id="fiscal-tributos">Tributos aproximados (IBPT)</h2>
      {versao ? (
        <dl className="pdv-fiscal-dados">
          <div><dt>Versão</dt><dd>{versao.versao} ({versao.fonte})</dd></div>
          <div><dt>Vigência</dt><dd>{dataBr(versao.vigenciaInicio)} a {dataBr(versao.vigenciaFim)}{versao.vigente ? "" : " · fora da vigência"}</dd></div>
          <div><dt>NCM na tabela</dt><dd>{versao.linhas.toLocaleString("pt-BR")}</dd></div>
        </dl>
      ) : <p className="pdv-muted">Nenhuma tabela importada.</p>}
      {versao && !versao.vigente && <Alert tone="warning">Esta tabela saiu da vigência. Baixe a nova no site do IBPT e importe.</Alert>}
      {podeAdministrar ? (
        <form className="pdv-form" onSubmit={(e) => void importar(e)} aria-label="Importar tabela do IBPT">
          <p className="pdv-muted">Baixe o arquivo de SP no site do IBPT (com o CNPJ do emitente) e escolha aqui. Importar a mesma versão de novo não duplica.</p>
          <label className="pdv-campo">
            <span>Arquivo do IBPT (.csv)</span>
            <input key={campoArquivo} type="file" accept=".csv,text/csv" onChange={(e) => { setResultado(null); setArquivo(e.target.files?.[0] ?? null); }} />
          </label>
          {progresso && <p className="pdv-muted" role="status">{progresso}</p>}
          {erro && <Alert tone="error">{erro}</Alert>}
          {resultado && <Alert tone="success">{resultado}</Alert>}
          <div className="pdv-acoes">
            <Button type="submit" disabled={ocupado} leadingIcon={<FileUp size={15} aria-hidden />}>{ocupado ? "Importando…" : "Importar tabela"}</Button>
          </div>
        </form>
      ) : <p className="pdv-muted">Só quem administra o fiscal do PDV importa a tabela.</p>}
    </section>
  );
}
