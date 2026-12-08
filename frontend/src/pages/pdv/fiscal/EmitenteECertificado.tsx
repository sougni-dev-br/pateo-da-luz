import { KeyRound, ShieldCheck, Upload } from "lucide-react";
import { useState, type FormEvent } from "react";

import { pdvFiscal, type Ambiente, type CadastrosFiscais, type Crt, type EmitenteEntrada, type EmpresaDoErp, type TaxaNaNota } from "../../../api/pdvFiscal";
import { Alert, Button, Select, TextField } from "../../../design-system";
import { useAcao } from "../useAcao";

const CRT: Record<Crt, string> = {
  SIMPLES: "Simples Nacional", SIMPLES_EXCESSO: "Simples Nacional, acima do sublimite", NORMAL: "Regime normal", MEI: "MEI",
};
const AMBIENTE: Record<Ambiente, string> = { HOMOLOGACAO: "Homologação (teste, sem valor fiscal)", PRODUCAO: "Produção" };
const TAXA: Record<TaxaNaNota, string> = {
  FORA_DA_NOTA: "Fora da nota (a nota leva só os produtos)",
  OUTRAS_DESPESAS: "Na nota, como outras despesas",
};

export const soDigitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
export const cnpjLegivel = (c: string) => (c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c);
const dataBr = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** Preenche o emitente com os dados da empresa do ERP; o que a empresa não tem fica para digitar. */
export function emitenteDaEmpresa(empresa: EmpresaDoErp, atual: EmitenteEntrada): EmitenteEntrada {
  return {
    ...atual, companyId: empresa.id, cnpj: soDigitos(empresa.cnpj), razaoSocial: empresa.legalName, nomeFantasia: empresa.tradeName,
    inscricaoEstadual: soDigitos(empresa.stateRegistration) || atual.inscricaoEstadual,
    logradouro: empresa.address ?? atual.logradouro, numero: empresa.addressNumber ?? atual.numero,
    complemento: empresa.addressComplement ?? atual.complemento, bairro: empresa.neighborhood ?? atual.bairro,
    municipio: empresa.city ?? atual.municipio, uf: (empresa.state ?? atual.uf).toUpperCase(),
    cep: soDigitos(empresa.zipCode) || atual.cep, telefone: soDigitos(empresa.phone) || atual.telefone,
  };
}

const VAZIO: EmitenteEntrada = {
  companyId: "", cnpj: "", inscricaoEstadual: "", razaoSocial: "", nomeFantasia: "", logradouro: "", numero: "", complemento: "", bairro: "",
  codigoMunicipio: "", municipio: "", uf: "SP", cep: "", telefone: "", crt: "SIMPLES", ambiente: "HOMOLOGACAO", serieNfce: 1, taxaServicoNaNota: "FORA_DA_NOTA",
};

type Props = { dados: CadastrosFiscais; podeAdministrar: boolean; aoSalvar: () => void };

export function EmitenteECertificado({ dados, podeAdministrar, aoSalvar }: Props) {
  return (
    <div className="pdv-fiscal-blocos">
      {!podeAdministrar && <Alert tone="info">Você vê os dados; só quem administra o fiscal do PDV altera emitente, certificado e CSC.</Alert>}
      <FormEmitente dados={dados} podeAdministrar={podeAdministrar} aoSalvar={aoSalvar} />
      <CertificadoA1 dados={dados} podeAdministrar={podeAdministrar} aoSalvar={aoSalvar} />
      {dados.emitente && <Csc dados={dados} podeAdministrar={podeAdministrar} aoSalvar={aoSalvar} />}
    </div>
  );
}

function FormEmitente({ dados, podeAdministrar, aoSalvar }: Props) {
  const inicial: EmitenteEntrada = dados.emitente
    ? (({ idCscHomologacao: _a, idCscProducao: _b, cscHomologacaoConfigurado: _c, cscProducaoConfigurado: _d, atualizadoEm: _e, ...resto }) => resto)(dados.emitente)
    : VAZIO;
  const [f, setF] = useState<EmitenteEntrada>(inicial);
  const [salvo, setSalvo] = useState(false);
  const { ocupado, erro, rodar } = useAcao();
  const campo = (nome: keyof EmitenteEntrada) => ({
    value: String(f[nome] ?? ""), disabled: !podeAdministrar,
    onChange: (e: { target: { value: string } }) => { setSalvo(false); setF({ ...f, [nome]: e.target.value }); },
  });

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const companyId = dados.temErp ? f.companyId || null : null;
    if (await rodar(() => pdvFiscal.salvarEmitente({ ...f, companyId, serieNfce: Number(f.serieNfce) }))) { setSalvo(true); aoSalvar(); }
  }

  return (
    <form className="pdv-cartao pdv-form" onSubmit={(e) => void salvar(e)} aria-labelledby="fiscal-emitente">
      <h2 id="fiscal-emitente">Emitente</h2>
      {/* Sem ERP (servidor da loja), não há empresa do cadastro: os dados do emitente são digitados aqui. */}
      {dados.temErp && (
        <Select label="Empresa do cadastro" value={f.companyId ?? ""} disabled={!podeAdministrar}
          onChange={(e) => { const emp = dados.empresas.find((x) => x.id === e.target.value); if (emp) { setSalvo(false); setF(emitenteDaEmpresa(emp, f)); } }}
          options={[{ value: "", label: "Escolha…" }, ...dados.empresas.map((x) => ({ value: x.id, label: `${x.tradeName} · ${cnpjLegivel(soDigitos(x.cnpj))}` }))]}
          hint="Os dados da empresa vêm preenchidos; confira cada um com o cartão do CNPJ e a inscrição estadual." />
      )}
      <div className="pdv-linha-campos">
        <TextField label="CNPJ" inputMode="numeric" {...campo("cnpj")} />
        <TextField label="Inscrição estadual" inputMode="numeric" {...campo("inscricaoEstadual")} />
      </div>
      <TextField label="Razão social" maxLength={60} {...campo("razaoSocial")} />
      <TextField label="Nome fantasia" maxLength={60} {...campo("nomeFantasia")} />
      <div className="pdv-linha-campos">
        <TextField label="Logradouro" maxLength={60} {...campo("logradouro")} />
        <TextField label="Número" maxLength={60} {...campo("numero")} />
      </div>
      <div className="pdv-linha-campos">
        <TextField label="Complemento" maxLength={60} {...campo("complemento")} />
        <TextField label="Bairro" maxLength={60} {...campo("bairro")} />
      </div>
      <div className="pdv-linha-campos">
        <TextField label="Município" maxLength={60} {...campo("municipio")} />
        <TextField label="Código IBGE do município" inputMode="numeric" maxLength={7} {...campo("codigoMunicipio")} hint="7 dígitos. São Paulo: 3550308." />
      </div>
      <div className="pdv-linha-campos">
        <TextField label="UF" maxLength={2} {...campo("uf")} />
        <TextField label="CEP" inputMode="numeric" {...campo("cep")} />
        <TextField label="Telefone" inputMode="tel" {...campo("telefone")} />
      </div>
      <div className="pdv-linha-campos">
        <Select label="Regime tributário (CRT)" {...campo("crt")} options={Object.entries(CRT).map(([value, label]) => ({ value, label }))}
          hint="Muda o que o cadastro fiscal de cada produto precisa ter." />
        <TextField label="Série da NFC-e" type="number" min={0} max={889} {...campo("serieNfce")} />
      </div>
      <Select label="Ambiente" {...campo("ambiente")}
        options={Object.entries(AMBIENTE).map(([value, label]) => ({ value, label, disabled: value === "PRODUCAO" && !dados.producaoLiberada }))}
        hint={dados.producaoLiberada ? "Produção exige certificado válido e CSC de produção." : "Produção ainda não foi liberada neste servidor."} />
      <Select label="Taxa de serviço na nota" {...campo("taxaServicoNaNota")} options={Object.entries(TAXA).map(([value, label]) => ({ value, label }))}
        hint="Como os 10% aparecem na NFC-e. Confirme com o contador antes da produção." />
      {erro && <Alert tone="error">{erro}</Alert>}
      {salvo && <Alert tone="success">Emitente salvo.</Alert>}
      {podeAdministrar && <div className="pdv-acoes"><Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar emitente"}</Button></div>}
    </form>
  );
}

/** Lê o arquivo como base64 sem o prefixo "data:…;base64,". */
const lerComoBase64 = (arquivo: File) => new Promise<string>((resolve, reject) => {
  const leitor = new FileReader();
  leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]*,/, ""));
  leitor.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
  leitor.readAsDataURL(arquivo);
});

function CertificadoA1({ dados, podeAdministrar, aoSalvar }: Props) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState("");
  const [enviado, setEnviado] = useState(false);
  const [campoArquivo, setCampoArquivo] = useState(0);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const c = dados.certificado;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!arquivo) return setErro("Escolha o arquivo .pfx do certificado.");
    if (!senha) return setErro("Digite a senha do certificado.");
    const ok = await rodar(async () => pdvFiscal.enviarCertificado(await lerComoBase64(arquivo), senha));
    // A senha não fica na tela depois do envio, deu certo ou não.
    setSenha("");
    if (ok) { setArquivo(null); setCampoArquivo((n) => n + 1); setEnviado(true); aoSalvar(); }
  }

  return (
    <section className="pdv-cartao pdv-form" aria-labelledby="fiscal-certificado">
      <h2 id="fiscal-certificado"><ShieldCheck size={18} aria-hidden /> Certificado digital A1</h2>
      {c ? (
        <dl className="pdv-fiscal-dados">
          <div><dt>Titular</dt><dd>{c.titular}</dd></div>
          <div><dt>CNPJ</dt><dd>{cnpjLegivel(c.cnpj)}</dd></div>
          <div><dt>Validade</dt><dd>{dataBr(c.validoDe)} a {dataBr(c.validoAte)}{c.vencido ? " · vencido" : ` · ${c.diasParaVencer} dia(s) restante(s)`}</dd></div>
          <div><dt>Enviado em</dt><dd>{dataBr(c.enviadoEm)}</dd></div>
        </dl>
      ) : <p className="pdv-muted">Nenhum certificado enviado.</p>}
      {c?.vencido && <Alert tone="error">Certificado vencido: a nota não sai com ele.</Alert>}
      {c?.venceEmBreve && <Alert tone="warning">Vence em {c.diasParaVencer} dia(s). Providencie o novo.</Alert>}
      {podeAdministrar && dados.emitente && (
        <form className="pdv-form" onSubmit={(e) => void enviar(e)} aria-label="Enviar certificado">
          <label className="pdv-campo">
            <span>{c ? "Trocar pelo arquivo" : "Arquivo do certificado"} (.pfx ou .p12)</span>
            <input key={campoArquivo} type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={(e) => { setEnviado(false); setArquivo(e.target.files?.[0] ?? null); }} />
          </label>
          <TextField label="Senha do certificado" type="password" autoComplete="off" value={senha} onChange={(e) => setSenha(e.target.value)}
            hint="Fica guardada cifrada no servidor; ninguém consegue vê-la depois." />
          {erro && <Alert tone="error">{erro}</Alert>}
          {enviado && <Alert tone="success">Certificado conferido e guardado.</Alert>}
          <div className="pdv-acoes">
            <Button type="submit" disabled={ocupado || !dados.chaveMestraConfigurada} leadingIcon={<Upload size={15} aria-hidden />}>
              {ocupado ? "Conferindo…" : "Enviar certificado"}
            </Button>
          </div>
        </form>
      )}
      {podeAdministrar && !dados.emitente && <p className="pdv-muted">Salve o emitente primeiro: o certificado precisa ser do mesmo CNPJ.</p>}
    </section>
  );
}

function Csc({ dados, podeAdministrar, aoSalvar }: Props) {
  const e = dados.emitente!;
  const [ambiente, setAmbiente] = useState<Ambiente>("HOMOLOGACAO");
  const [idCsc, setIdCsc] = useState("");
  const [csc, setCsc] = useState("");
  const [salvo, setSalvo] = useState(false);
  const { ocupado, erro, rodar } = useAcao();

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    const ok = await rodar(() => pdvFiscal.salvarCsc(ambiente, idCsc.trim(), csc.trim()));
    setCsc("");
    if (ok) { setIdCsc(""); setSalvo(true); aoSalvar(); }
  }

  const situacao = (configurado: boolean, idAtual: string | null) => (configurado ? `cadastrado (identificador ${idAtual})` : "não cadastrado");
  return (
    <section className="pdv-cartao pdv-form" aria-labelledby="fiscal-csc">
      <h2 id="fiscal-csc"><KeyRound size={18} aria-hidden /> Código de segurança do contribuinte (CSC)</h2>
      <p className="pdv-muted">Gerado no site da SEFAZ-SP, um para homologação e outro para produção. Vai no QR Code da nota.</p>
      <dl className="pdv-fiscal-dados">
        <div><dt>Homologação</dt><dd>{situacao(e.cscHomologacaoConfigurado, e.idCscHomologacao)}</dd></div>
        <div><dt>Produção</dt><dd>{situacao(e.cscProducaoConfigurado, e.idCscProducao)}</dd></div>
      </dl>
      {podeAdministrar && (
        <form className="pdv-form" onSubmit={(ev) => void salvar(ev)} aria-label="Cadastrar CSC">
          <div className="pdv-linha-campos">
            <Select label="Ambiente" value={ambiente} onChange={(ev) => setAmbiente(ev.target.value as Ambiente)}
              options={[{ value: "HOMOLOGACAO", label: "Homologação" }, { value: "PRODUCAO", label: "Produção" }]} />
            <TextField label="Identificador (ID do CSC)" inputMode="numeric" maxLength={6} value={idCsc} onChange={(ev) => setIdCsc(ev.target.value)} />
          </div>
          <TextField label="CSC" type="password" autoComplete="off" maxLength={36} value={csc} onChange={(ev) => { setSalvo(false); setCsc(ev.target.value); }}
            hint="Guardado cifrado; depois de salvo, não aparece mais." />
          {erro && <Alert tone="error">{erro}</Alert>}
          {salvo && <Alert tone="success">CSC guardado.</Alert>}
          <div className="pdv-acoes">
            <Button type="submit" disabled={ocupado || !dados.chaveMestraConfigurada}>{ocupado ? "Salvando…" : "Salvar CSC"}</Button>
          </div>
        </form>
      )}
    </section>
  );
}
