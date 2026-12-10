import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { pdvFiscal, type CadastrosFiscais } from "../../../api/pdvFiscal";
import { Alert, Button, Tabs, abaDoPainel, idDoPainel } from "../../../design-system";
import "../pdv.css";
import "./fiscal.css";
import { AvisoDoEu } from "../AvisoDoEu";
import { useAcao } from "../useAcao";
import { useEuNoPdv } from "../useEuNoPdv";
import { Credenciadoras } from "./Credenciadoras";
import { Maquininhas } from "./Maquininhas";
import { EmitenteECertificado } from "./EmitenteECertificado";
import { ExportacaoContador } from "./ExportacaoContador";
import { ProdutosFiscais } from "./ProdutosFiscais";
import { TributosAproximados } from "./TributosAproximados";

const ABAS = [
  { value: "emitente", label: "Emitente e certificado" },
  { value: "produtos", label: "Cadastro fiscal dos produtos" },
  { value: "tributos", label: "Tributos aproximados" },
  { value: "credenciadoras", label: "Maquininhas" },
  { value: "exportacao", label: "Exportação para o contador" },
] as const;
type Aba = (typeof ABAS)[number]["value"];

/**
 * PDV › Fiscal: o que a NFC-e precisa e a chave que liga a emissão no fechamento da conta. `noAparelho`: na gestão do
 * aparelho, sem o atalho de volta ao PDV do ERP.
 */
export function FiscalDoPdv({ noAparelho = false }: { noAparelho?: boolean } = {}) {
  const quem = useEuNoPdv();
  const [parametros, setParametros] = useSearchParams();
  // Baixar o XML traz o CPF/CNPJ inteiro: a aba de exportação só aparece para quem aprova no fiscal (plano §8.3).
  const podeExportar = !noAparelho && quem.pode("pdv-fiscal", "approve");
  const abas = ABAS.filter((a) => a.value !== "exportacao" || podeExportar);
  const aba = (abas.some((a) => a.value === parametros.get("aba")) ? parametros.get("aba") : "emitente") as Aba;
  const [dados, setDados] = useState<CadastrosFiscais | null>(null);
  const { erro, ocupado, rodar } = useAcao();
  // O que a pessoa faz aqui vem da pessoa do PDV (GET /pdv/eu), não da permissão do ERP (A1 (g)). Carregando: nada liberado.
  const podeAdministrar = quem.pode("pdv-fiscal", "admin");
  const podeEditarProdutos = quem.pode("pdv-fiscal", "edit");

  const carregar = useCallback(() => rodar(async () => setDados(await pdvFiscal.cadastros())), [rodar]);
  useEffect(() => { void carregar(); }, [carregar]);

  if (quem.erro) return <div className="pdv pdv-fiscal"><AvisoDoEu erro={quem.erro} aoTentarDeNovo={() => void quem.recarregar()} /></div>;
  return (
    <div className="pdv pdv-fiscal">
      <header className="pdv-barra">
        {!noAparelho && <Link className="pdv-link" to="/pdv"><ArrowLeft size={16} aria-hidden /> Voltar ao PDV</Link>}
        <h1>Fiscal do PDV</h1>
      </header>
      <p className="pdv-muted pdv-fiscal-intro">
        Os dados que a nota fiscal do salão (NFC-e) usa. A nota é emitida no fechamento da conta, quando a emissão está ligada.
      </p>
      {dados && <Situacao dados={dados} />}
      {dados && (
        <div className="pdv-fiscal-emissao">
          <Alert tone={dados.emitirNfce ? "success" : "info"}>
            {dados.emitirNfce
              ? `Emissão de NFC-e ligada (${dados.emitente?.ambiente === "PRODUCAO" ? "produção" : "homologação, sem valor fiscal"}): toda conta fechada gera nota.`
              : "Emissão de NFC-e desligada: as contas fecham sem nota."}
          </Alert>
          {podeAdministrar && (
            <Button variant={dados.emitirNfce ? "secondary" : "primary"} disabled={ocupado}
              onClick={() => void rodar(async () => { await pdvFiscal.ligarEmissao(!dados.emitirNfce); await carregar(); })}>
              {dados.emitirNfce ? "Desligar a emissão" : "Ligar a emissão de NFC-e"}
            </Button>
          )}
        </div>
      )}
      <Tabs tabs={abas} value={aba} onChange={(v) => setParametros({ aba: v })} idBase="pdv-fiscal" aria-label="Fiscal do PDV" />
      <div id={idDoPainel("pdv-fiscal")} role="tabpanel" aria-labelledby={abaDoPainel("pdv-fiscal", aba)} className="pdv-cad-painel">
        {erro && <Alert tone="error">{erro}</Alert>}
        {!dados && !erro && <p className="pdv-muted">Carregando…</p>}
        {dados && aba === "emitente" && <EmitenteECertificado dados={dados} podeAdministrar={podeAdministrar} aoSalvar={() => void carregar()} />}
        {dados && aba === "produtos" && <ProdutosFiscais crt={dados.emitente?.crt ?? null} podeEditar={podeEditarProdutos} aoSalvar={() => void carregar()} />}
        {dados && aba === "tributos" && <TributosAproximados versao={dados.tributos} podeAdministrar={podeAdministrar} aoImportar={() => void carregar()} />}
        {dados && aba === "exportacao" && <ExportacaoContador />}
        {dados && aba === "credenciadoras" && (
          <div style={{ display: "grid", gap: 24 }}>
            <Credenciadoras lista={dados.credenciadoras} podeAdministrar={podeAdministrar} aoSalvar={() => void carregar()} />
            <Maquininhas lista={dados.maquininhas ?? []} credenciadoras={dados.credenciadoras} podeAdministrar={podeAdministrar} aoSalvar={() => void carregar()} />
          </div>
        )}
      </div>
    </div>
  );
}

/** O que ainda falta para a nota, em uma linha por item, do mais grave para o menos. */
function Situacao({ dados }: { dados: CadastrosFiscais }) {
  const avisos: Array<{ tom: "error" | "warning" | "info"; texto: string }> = [];
  if (!dados.chaveMestraConfigurada) {
    avisos.push({ tom: "error", texto: "O servidor está sem a chave que protege certificado e CSC (FISCAL_CHAVE_MESTRA). Sem ela, não dá para guardá-los." });
  }
  if (!dados.emitente) avisos.push({ tom: "warning", texto: "Falta cadastrar o emitente." });
  if (dados.certificado?.vencido) avisos.push({ tom: "error", texto: "O certificado A1 venceu. Envie o novo." });
  else if (!dados.certificado) avisos.push({ tom: "warning", texto: "Falta enviar o certificado A1." });
  else if (dados.certificado.venceEmBreve) avisos.push({ tom: "warning", texto: `O certificado A1 vence em ${dados.certificado.diasParaVencer} dia(s).` });
  if (dados.emitente && !dados.emitente.cscHomologacaoConfigurado) avisos.push({ tom: "warning", texto: "Falta o CSC de homologação." });
  if (dados.produtos.incompletos > 0) avisos.push({ tom: "warning", texto: `${dados.produtos.incompletos} produto(s) ativo(s) com cadastro fiscal incompleto.` });
  if (!dados.tributos) avisos.push({ tom: "warning", texto: "Falta importar a tabela de tributos aproximados (IBPT)." });
  else if (!dados.tributos.vigente) avisos.push({ tom: "warning", texto: `A tabela de tributos ${dados.tributos.versao} saiu da vigência. Importe a nova.` });
  if (avisos.length === 0) return <Alert tone="success">Cadastros fiscais completos para a homologação.</Alert>;
  return (
    <ul className="pdv-fiscal-situacao" aria-label="O que falta para a nota">
      {avisos.map((a) => <li key={a.texto}><Alert tone={a.tom}>{a.texto}</Alert></li>)}
    </ul>
  );
}
