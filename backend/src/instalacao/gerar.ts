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

/** Variáveis que o programa e o atualizador precisam; a senha do banco fica só em `loja.env` (na raiz), nunca aqui. */
export function variaveisDoPrograma(i: Instalacao): Record<string, string> {
  return {
    PDV_INSTALACAO_DIR: i.raiz,
    PDV_ATUALIZACAO_DIR: i.atualizacao,
    PDV_SERVICO_NOME: i.servico,
    PDV_ATUALIZADOR_TAREFA: i.tarefa,
    PDV_BACKUP_DIR: i.backups,
    // Sem isto a loja sobe como desenvolvimento e pula as conferências de ambiente (chave fiscal, raízes da SEFAZ).
    NODE_ENV: "production",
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
 * A chave que cifra os certificados fiscais guardados no banco da loja. É uma por loja, gerada uma só vez no computador
 * dela e gravada no `loja.env` sem passar pela tela. Trocá-la deixaria os certificados guardados ilegíveis.
 */
export function gerarRoteiroDaChaveFiscal(i: Instalacao): string {
  validarInstalacao(i);
  const arquivo = `${i.raiz}\\loja.env`.replace(/'/g, "''");
  return `# Chave fiscal da loja (gerado). Rode no PowerShell COMO ADMINISTRADOR, depois de criar o loja.env.
$ErrorActionPreference = 'Stop'
$arquivo = '${arquivo}'
if (-not (Test-Path -LiteralPath $arquivo)) { throw "Crie primeiro o $arquivo (com a senha do banco) e rode de novo." }
$inicio = [System.IO.File]::ReadAllBytes($arquivo) | Select-Object -First 2
if ($inicio.Count -ge 2 -and (($inicio[0] -eq 255 -and $inicio[1] -eq 254) -or ($inicio[0] -eq 254 -and $inicio[1] -eq 255))) {
  throw 'O loja.env está em UTF-16 (criado com > ou Out-File). Salve-o como ASCII/UTF-8 e rode de novo.'
}
$existente = Select-String -LiteralPath $arquivo -Pattern '^\\s*FISCAL_CHAVE_MESTRA=(.*)$' | Select-Object -First 1
if ($existente) {
  $valor = $existente.Matches[0].Groups[1].Value.Trim().Trim('"', "'")
  $tamanho = 0
  try { $tamanho = [Convert]::FromBase64String($valor).Length } catch { $tamanho = 0 }
  if ($tamanho -ne 32) { throw 'O loja.env tem a linha FISCAL_CHAVE_MESTRA= vazia ou inválida (precisa de 32 bytes em base64). Apague essa linha e rode de novo.' }
  Write-Host 'O loja.env já tem a chave fiscal. Nada foi trocado: trocar a chave deixaria os certificados guardados ilegíveis.'
  return
}
$bytes = New-Object byte[] 32
$gerador = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$gerador.GetBytes($bytes)
$gerador.Dispose()
$chave = [Convert]::ToBase64String($bytes)
$conteudo = [System.IO.File]::ReadAllText($arquivo)
$quebra = ''
if ($conteudo.Length -gt 0 -and -not $conteudo.EndsWith("\`n")) { $quebra = "\`r\`n" }
[System.IO.File]::AppendAllText($arquivo, "\${quebra}FISCAL_CHAVE_MESTRA=$chave\`r\`n", [System.Text.Encoding]::ASCII)
if ((& icacls $arquivo) -match 'Users|Everyone|Authenticated Users|Usuários') { Write-Warning 'O loja.env está legível por usuários comuns. Refaça as permissões: só SYSTEM, Administradores e a conta do serviço (leitura).' }
Write-Host 'Chave fiscal gravada no loja.env. Guarde uma cópia desse arquivo fora do computador: sem a chave, os certificados guardados no banco não abrem.'
`;
}

/**
 * O atalho "Shine PDV": abre a tela da loja em janela própria (sem abas nem barra de endereço) e maximizada, pelo Edge
 * ou pelo Chrome já instalado. Pode ser rodado de novo, e sozinho, numa loja já instalada.
 */
export function gerarRoteiroDoAtalho(i: Instalacao): string {
  validarInstalacao(i);
  const q = (t: string) => `'${t.replace(/'/g, "''")}'`;
  return `# Atalho do Shine PDV (gerado). Sem parâmetros vale para todos os usuários (PowerShell COMO ADMINISTRADOR);
# com -SoParaMim cria só na área de trabalho de quem está rodando.
param([int]$Porta = 3401, [switch]$SoParaMim)
$ErrorActionPreference = 'Stop'
$icone = ${q(`${i.raiz}\\shine-pdv.ico`)}
$iconeAqui = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'shine-pdv.ico'
if (-not (Test-Path -LiteralPath $icone)) { $icone = $iconeAqui }
$navegador = foreach ($nome in 'msedge.exe', 'chrome.exe') {
  foreach ($base in 'HKLM:', 'HKCU:') {
    $chave = "$base\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$nome"
    if (Test-Path -LiteralPath $chave) { (Get-ItemProperty -LiteralPath $chave).'(default)' }
  }
}
$navegador = @($navegador | Where-Object { $_ -and (Test-Path -LiteralPath $_) })[0]
if (-not $navegador) { Write-Warning 'Nem Edge nem Chrome encontrados: o atalho não foi criado.'; return }
$endereco = "http://127.0.0.1:$Porta/"
$pastas = if ($SoParaMim) { @([Environment]::GetFolderPath('Desktop')) } else {
  @([Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('CommonPrograms'))
}
$shell = New-Object -ComObject WScript.Shell
foreach ($pasta in $pastas) {
  $atalho = $shell.CreateShortcut((Join-Path $pasta 'Shine PDV.lnk'))
  $atalho.TargetPath = $navegador
  $atalho.Arguments = "--app=$endereco --start-maximized"
  if (Test-Path -LiteralPath $icone) { $atalho.IconLocation = "$icone,0" }
  $atalho.Description = 'Shine PDV'
  $atalho.Save()
}
Write-Host "Atalho 'Shine PDV' criado."
`;
}

/**
 * O roteiro do administrador. Ordem: confere o WinSW → cria as pastas → fecha as permissões → grava as configurações →
 * instala o serviço e a tarefa. Não liga o serviço: antes é preciso colocar a primeira versão em `versoes\` e escrever
 * `loja.env` na raiz (com a senha do banco), e isso é feito de propósito à mão; depois `chave-fiscal.ps1` gera a chave fiscal.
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
foreach ($p in @($raiz, "$raiz\\versoes", "$raiz\\dados", "$raiz\\dados\\logs", "$raiz\\node", $atualizacao, "$atualizacao\\baixados", "$atualizacao\\estado", $backups, "$raiz\\protegido", "$raiz\\protegido\\backups", "$raiz\\protegido\\logs")) {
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

# 4. Arquivos de instalação.
Copy-Item -LiteralPath (Join-Path $aqui 'lancador.mjs') -Destination "$raiz\\lancador.mjs" -Force
Copy-Item -LiteralPath (Join-Path $aqui 'shine-pdv.ico') -Destination "$raiz\\shine-pdv.ico" -Force
& icacls "$raiz\\shine-pdv.ico" /grant '*S-1-5-32-545:R' | Out-Null  # o atalho de quem não é administrador lê o ícone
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
if ((Test-Path -LiteralPath "$raiz\\loja.env") -and -not (Select-String -LiteralPath "$raiz\\loja.env" -Pattern '^\\s*FISCAL_CHAVE_MESTRA=.+' -Quiet)) {
  Write-Warning 'Já existe um loja.env sem a chave fiscal: como a loja agora é de produção, ela não sobe sem ela. Rode chave-fiscal.ps1 antes de ligar o serviço.'
}
# 8. Atalho na área de trabalho e no menu Iniciar.
& (Join-Path $aqui 'atalho.ps1')
Write-Host 'Pronto. Falta: primeira versao em versoes, atual.json, loja.env (na raiz), rodar chave-fiscal.ps1 e ligar o serviço.'
`;
}
