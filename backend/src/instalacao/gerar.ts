// Gera os arquivos da instalação do PDV da loja no Windows (plano da atualização, U6): configuração do serviço (WinSW),
// tarefa agendada do atualizador e o roteiro PowerShell que cria as pastas, as permissões e instala tudo.
// Só gera texto: nada aqui mexe no computador. Quem roda o roteiro é um administrador, no mini-PC.

/** WinSW v2.14.2, x64 (winsw/winsw no GitHub). O roteiro recusa um arquivo com outro SHA-256. */
export const WINSW_VERSAO = "v2.14.2";
export const WINSW_SHA256 = "77bc980a0ad882ada588d7682ad4281fcdf4a540e6dd599e35d3a28d1f622448";

export interface Instalacao {
  /** Pasta da instalação, ex.: C:\ShinePDV */
  raiz: string;
  /** Pasta das atualizações (baixados, estado), ex.: C:\ShinePDV\atualizacao */
  atualizacao: string;
  /** Nome do serviço do Windows, ex.: ShinePDV */
  servico: string;
  /** Nome da tarefa agendada do atualizador */
  tarefa: string;
  /** Pasta dos backups */
  backups: string;
  /** Conta que roda o programa da loja */
  contaDoServico: string;
}

const NOME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const CAMINHO = /^[A-Za-z]:\\[^"<>|*?\r\n%$`;&]*$/;
const CONTA = /^(NT AUTHORITY\\(LocalService|NetworkService)|NT SERVICE\\[A-Za-z0-9_.-]{1,80})$/;

export function validarInstalacao(i: Instalacao): void {
  for (const [campo, valor] of [["servico", i.servico], ["tarefa", i.tarefa]] as const) {
    if (!NOME.test(valor)) throw new Error(`Nome inválido em ${campo}: use letras, números, ponto, traço e sublinhado.`);
  }
  for (const [campo, valor] of [["raiz", i.raiz], ["atualizacao", i.atualizacao], ["backups", i.backups]] as const) {
    if (!CAMINHO.test(valor) || valor.endsWith("\\") || valor.split("\\").includes("..")) throw new Error(`Caminho inválido em ${campo}: use um caminho absoluto de disco, sem .. e sem caracteres especiais.`);
  }
  if (!CONTA.test(i.contaDoServico)) throw new Error("A conta do serviço deve ser LocalService, NetworkService ou uma conta virtual NT SERVICE\\nome (nunca administrador).");
}

export const padrao = (raiz = "C:\\ShinePDV"): Instalacao => ({
  raiz,
  atualizacao: `${raiz}\\atualizacao`,
  servico: "ShinePDV",
  tarefa: "ShinePDV-Atualizador",
  backups: `${raiz}\\backups`,
  contaDoServico: "NT AUTHORITY\\LocalService",
});

/** O WinSW lê `<domain>` e `<user>`; uma tag `<username>` seria ignorada e o serviço subiria como LocalSystem. */
export const dominioDaConta = (conta: string) => conta.split("\\")[0];
export const nomeDaConta = (conta: string) => conta.split("\\")[1];

const xml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Variáveis que o programa e o atualizador precisam; a senha do banco fica só em `dados\loja.env`, nunca aqui. */
export function variaveisDoPrograma(i: Instalacao): Record<string, string> {
  return {
    PDV_INSTALACAO_DIR: i.raiz,
    PDV_ATUALIZACAO_DIR: i.atualizacao,
    PDV_SERVICO_NOME: i.servico,
    PDV_ATUALIZADOR_TAREFA: i.tarefa,
    PDV_BACKUP_DIR: i.backups,
  };
}

/** `instalacao.env`: onde está cada coisa. Fica na raiz (só administradores escrevem) e vale também para o atualizador. */
export function gerarEnvDaInstalacao(i: Instalacao): string {
  validarInstalacao(i);
  return `${Object.entries(variaveisDoPrograma(i)).map(([n, v]) => `${n}=${v}`).join("\r\n")}\r\n`;
}

/** Configuração do WinSW: liga o lançador com o Node estável, reinicia se cair e guarda o registro. */
export function gerarXmlDoServico(i: Instalacao): string {
  validarInstalacao(i);
  const env = Object.entries(variaveisDoPrograma(i)).map(([n, v]) => `  <env name="${xml(n)}" value="${xml(v)}" />`).join("\n");
  return `<service>
  <id>${xml(i.servico)}</id>
  <name>Shine PDV (loja)</name>
  <description>Programa de vendas da loja. Atualizado pelo próprio PDV.</description>
  <executable>${xml(i.raiz)}\\node\\node.exe</executable>
  <arguments>"${xml(i.raiz)}\\lancador.mjs"</arguments>
  <workingdirectory>${xml(i.raiz)}</workingdirectory>
${env}
  <serviceaccount>
    <domain>${xml(dominioDaConta(i.contaDoServico))}</domain>
    <user>${xml(nomeDaConta(i.contaDoServico))}</user>
    <allowservicelogon>false</allowservicelogon>
  </serviceaccount>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="5 sec" />
  <onfailure action="restart" delay="15 sec" />
  <onfailure action="restart" delay="60 sec" />
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>30 sec</stoptimeout>
  <logpath>${xml(i.raiz)}\\dados\\logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5120</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
</service>
`;
}

/** Tarefa agendada (SYSTEM, ao ligar o computador, nunca duas ao mesmo tempo). O próprio PDV a dispara com `schtasks /Run`. */
export function gerarXmlDaTarefa(i: Instalacao): string {
  validarInstalacao(i);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Atualizador do Shine PDV: troca a versão, confere e volta se der errado.</Description></RegistrationInfo>
  <Triggers><BootTrigger><Delay>PT1M</Delay></BootTrigger></Triggers>
  <Principals><Principal id="Autor"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT2H</ExecutionTimeLimit>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Autor">
    <Exec>
      <Command>${xml(i.raiz)}\\node\\node.exe</Command>
      <Arguments>"${xml(i.raiz)}\\lancador.mjs" atualizador</Arguments>
      <WorkingDirectory>${xml(i.raiz)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

/**
 * O roteiro do administrador. Ordem: confere o WinSW → cria as pastas → fecha as permissões → grava as configurações →
 * instala o serviço e a tarefa. Não liga o serviço: antes é preciso colocar a primeira versão em `versoes\` e escrever
 * `dados\loja.env` (com a senha do banco), e isso é feito de propósito à mão.
 */
export function gerarRoteiro(i: Instalacao): string {
  validarInstalacao(i);
  const q = (t: string) => `'${t.replace(/'/g, "''")}'`;
  const conta = q(i.contaDoServico);
  return `# Instalação do Shine PDV (gerado). Rode no PowerShell COMO ADMINISTRADOR, na pasta onde estão estes arquivos.
# Não liga o serviço: antes coloque a primeira versão em versoes\\X.Y.Z e escreva loja.env na raiz.
$ErrorActionPreference = 'Stop'
$raiz = ${q(i.raiz)}
$atualizacao = ${q(i.atualizacao)}
$backups = ${q(i.backups)}
$servico = ${q(i.servico)}
$tarefa = ${q(i.tarefa)}
$conta = ${conta}
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path

# 1. O WinSW tem de ser o arquivo conferido (${WINSW_VERSAO}).
$winsw = Join-Path $aqui 'WinSW-x64.exe'
$soma = (Get-FileHash -Algorithm SHA256 -LiteralPath $winsw).Hash.ToLower()
if ($soma -ne '${WINSW_SHA256}') { throw "WinSW-x64.exe com SHA-256 diferente do esperado ($soma). Nada foi instalado." }

# 2. Pastas.
foreach ($p in @($raiz, "$raiz\\versoes", "$raiz\\dados", "$raiz\\dados\\logs", "$raiz\\node", $atualizacao, "$atualizacao\\baixados", "$atualizacao\\estado", $backups, "$raiz\\protegido", "$raiz\\protegido\\backups", "$raiz\\protegido\\logs", "$raiz\\certificado")) {
  New-Item -ItemType Directory -Force -Path $p | Out-Null
}

# 3. Permissões. Administradores e SYSTEM mandam em tudo; o programa da loja só lê o programa e escreve nos dados.
function Fechar($caminho, $regras) {
  & icacls $caminho /inheritance:r | Out-Null
  & icacls $caminho /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  foreach ($r in $regras) { & icacls $caminho /grant:r $r | Out-Null }
}
Fechar $raiz @("\${conta}:(OI)(CI)RX")  # lê lancador.mjs e atual.json; as pastas de dados abaixo têm a própria regra
Fechar "$raiz\\versoes" @("\${conta}:(OI)(CI)RX")
Fechar "$raiz\\node" @("\${conta}:(OI)(CI)RX")
Fechar "$raiz\\dados" @("\${conta}:(OI)(CI)M")  # logs; nada que o SYSTEM leia fica aqui
Fechar $backups @("\${conta}:(OI)(CI)M")
Fechar $atualizacao @("\${conta}:(OI)(CI)M")
Fechar "$atualizacao\\estado" @("\${conta}:(OI)(CI)RX")  # só o atualizador escreve aqui
Fechar "$raiz\\protegido" @()  # backups da atualização e registro do atualizador: nem a leitura é do programa
Fechar "$raiz\\certificado" @("\${conta}:(OI)(CI)RX")  # certificado HTTPS: o programa só lê; quem renova é o administrador

# Só a porta do HTTPS, só para a rede local, nunca em rede pública. Sem certificado não há quem responda nela.
# Quem mudar PDV_HTTPS_PORTA muda também esta regra.
$regra = 'Shine PDV (HTTPS)'
Get-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $regra -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3443 -RemoteAddress LocalSubnet -Profile Private,Domain | Out-Null
if (Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Public') { Write-Warning 'A rede deste computador está como Pública: mude para Privada, senão os aparelhos não alcançam o PDV.' }

# 4. Arquivos de instalação.
Copy-Item -LiteralPath (Join-Path $aqui 'lancador.mjs') -Destination "$raiz\\lancador.mjs" -Force
Copy-Item -LiteralPath $winsw -Destination "$raiz\\$servico.exe" -Force
Copy-Item -LiteralPath (Join-Path $aqui 'instalacao.env') -Destination "$raiz\\instalacao.env" -Force
Copy-Item -LiteralPath (Join-Path $aqui 'servico.xml') -Destination "$raiz\\$servico.xml" -Force
if (-not (Test-Path "$raiz\\node\\node.exe")) { Write-Warning "Coloque o node.exe em $raiz\\node antes de ligar o serviço." }

# 5. Serviço e tarefa (não liga).
& "$raiz\\$servico.exe" install
if ($LASTEXITCODE -ne 0) { throw 'Não consegui instalar o serviço.' }
Register-ScheduledTask -TaskName $tarefa -Xml (Get-Content -Raw -LiteralPath (Join-Path $aqui 'tarefa.xml')) -Force | Out-Null

# 6. O programa da loja (conta do servico) so pode LER e DISPARAR a tarefa; SYSTEM e administradores mandam nela.
$sid = (New-Object System.Security.Principal.NTAccount($conta)).Translate([System.Security.Principal.SecurityIdentifier]).Value
$agenda = New-Object -ComObject Schedule.Service
$agenda.Connect()
$agenda.GetFolder('\').GetTask($tarefa).SetSecurityDescriptor("D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;$sid)", 0)

# 7. Conferencias: o que foi instalado e o que era para ser.
$instalado = Get-CimInstance Win32_Service -Filter "Name='$servico'"
if ($instalado.StartName -ne $conta) { throw "O servico ficou com a conta '$($instalado.StartName)' e nao '$conta'. Remova com: & '$raiz\$servico.exe' uninstall" }
if (-not (Get-ScheduledTask -TaskName $tarefa -ErrorAction SilentlyContinue)) { throw 'A tarefa do atualizador nao foi criada.' }
Write-Host 'Pronto. Falta: primeira versao em versoes, atual.json, loja.env (na raiz) e ligar o serviço.'
`;
}
