import { describe, expect, it } from "vitest";

import { gerarRoteiroDaChaveFiscal, gerarEnvDaInstalacao, gerarRoteiro, gerarRoteiroDoAtalho, gerarXmlDaTarefa, gerarXmlDoServico, padrao, validarInstalacao, WINSW_SHA256 } from "../../../instalacao/gerar.js";

describe("configuração do serviço (WinSW)", () => {
  const xml = gerarXmlDoServico(padrao());

  it("liga o lançador com o Node estável, reinicia sozinho e roda com conta de poucos poderes", () => {
    expect(xml).toContain("<executable>C:\\ShinePDV\\node\\node.exe</executable>");
    expect(xml).toContain('<arguments>"C:\\ShinePDV\\lancador.mjs"</arguments>');
    expect(xml).toContain("<domain>NT AUTHORITY</domain>");
    expect(xml).toContain("<user>LocalService</user>");
    expect(xml).not.toContain("<username>"); // o WinSW ignora essa tag e o servico subiria como LocalSystem
    expect(xml).toContain('<onfailure action="restart"');
    expect(xml).not.toContain('action="reboot"');
    expect(xml).toContain("<startmode>Automatic</startmode>");
  });

  it("o log do WinSW vai para a pasta que a conta do serviço pode escrever", () => {
    expect(xml).toContain("<logpath>C:\\ShinePDV\\dados\\logs</logpath>");
  });

  it("passa ao programa onde está tudo e nunca leva senha", () => {
    expect(xml).toContain('name="PDV_INSTALACAO_DIR" value="C:\\ShinePDV"');
    expect(xml).toContain('name="PDV_ATUALIZADOR_TAREFA" value="ShinePDV-Atualizador"');
    expect(xml).not.toMatch(/PASSWORD|SENHA|DATABASE_URL/i);
  });
});

describe("tarefa do atualizador", () => {
  const xml = gerarXmlDaTarefa(padrao());
  it("roda como SYSTEM, ao ligar, nunca duas ao mesmo tempo, com o lançador em modo atualizador", () => {
    expect(xml).toContain("<UserId>S-1-5-18</UserId>");
    expect(xml).toContain("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
    expect(xml).toContain("<BootTrigger>");
    expect(xml).toContain('lancador.mjs" atualizador');
    expect(xml).toContain("<AllowStartOnDemand>true</AllowStartOnDemand>");
  });
});

describe("roteiro do administrador", () => {
  const ps = gerarRoteiro(padrao());
  it("confere o SHA-256 do WinSW antes de qualquer coisa", () => {
    expect(ps).toContain(WINSW_SHA256);
    expect(ps.indexOf("Get-FileHash")).toBeLessThan(ps.indexOf("New-Item"));
    expect(ps.indexOf("Get-FileHash")).toBeLessThan(ps.indexOf("install"));
  });
  it("fecha as permissões: só SYSTEM e administradores escrevem no programa e no estado do atualizador", () => {
    expect(ps).toContain("*S-1-5-18:(OI)(CI)F");
    expect(ps).toContain("*S-1-5-32-544:(OI)(CI)F");
    expect(ps).toMatch(/Fechar "\$atualizacao\\estado" @\("\\\$\{?conta\}?:\(OI\)\(CI\)RX"\)|estado.*RX/);
    expect(ps).not.toMatch(/versoes.*:\(OI\)\(CI\)(M|F)"/);
  });
  it("a conta do serviço lê a raiz inteira (lançador e ponteiro) mas só escreve em dados, backups e baixados", () => {
    expect(ps).toContain('Fechar $raiz @("${conta}:(OI)(CI)RX")');
    expect(ps).toContain('Fechar "$raiz\\dados" @("${conta}:(OI)(CI)M")');
  });
  it("a pasta protegida é só de SYSTEM e administradores", () => {
    expect(ps).toContain('Fechar "$raiz\\protegido" @()');
    expect(ps).toContain('"$raiz\\protegido\\backups"');
    expect(ps).toContain('"$raiz\\protegido\\logs"');
  });
  it("só a conta do serviço pode ler e disparar a tarefa; confere a conta instalada e falha alto", () => {
    expect(ps).toContain("(A;;GRGX;;;$sid)");
    expect(ps).toContain("SetSecurityDescriptor");
    expect(ps).toContain("StartName -ne $conta");
  });
  it("não liga o serviço sozinho", () => {
    expect(ps).not.toMatch(/Start-Service|\.exe" start|sc\.exe start/i);
  });
});

describe("instalacao.env", () => {
  it("leva os caminhos para o programa e para o atualizador, sem senha, e o roteiro o copia para a raiz", () => {
    const env = gerarEnvDaInstalacao(padrao());
    for (const n of ["PDV_INSTALACAO_DIR=C:\\ShinePDV", "PDV_ATUALIZACAO_DIR=C:\\ShinePDV\\atualizacao", "PDV_SERVICO_NOME=ShinePDV", "PDV_ATUALIZADOR_TAREFA=ShinePDV-Atualizador", "PDV_BACKUP_DIR=C:\\ShinePDV\\backups"]) expect(env).toContain(n);
    expect(env).not.toMatch(/SENHA|PASSWORD|DATABASE_URL/i);
    expect(gerarRoteiro(padrao())).toContain("instalacao.env");
  });
});

describe("atalho do PDV na área de trabalho", () => {
  const atalho = gerarRoteiroDoAtalho(padrao());
  it("abre o PDV da própria máquina em janela própria e maximizada, com o ícone da marca", () => {
    expect(atalho).toContain("--app=$endereco --start-maximized");
    expect(atalho).toContain("[int]$Porta = 3401");
    expect(atalho).toContain("http://127.0.0.1:$Porta/");
    expect(atalho).toContain("C:\\ShinePDV\\shine-pdv.ico");
    expect(atalho).toContain("msedge.exe");
  });
  it("a instalação copia o ícone e cria o atalho sem derrubar a instalação se não houver navegador", () => {
    const ps = gerarRoteiro(padrao());
    expect(ps).toContain("shine-pdv.ico");
    expect(ps).toContain("atalho.ps1");
    expect(ps).toContain("/grant '*S-1-5-32-545:R'");
    expect(atalho).toContain("Write-Warning");
  });
});

describe("modo de produção e chave fiscal da loja", () => {
  it("a instalação marca o programa como produção, no instalacao.env e no serviço, para as conferências de ambiente rodarem", () => {
    expect(gerarEnvDaInstalacao(padrao())).toContain("NODE_ENV=production");
    expect(gerarXmlDoServico(padrao())).toContain('<env name="NODE_ENV" value="production" />');
  });

  const chave = gerarRoteiroDaChaveFiscal(padrao());
  it("a chave fiscal é gerada uma vez, com 32 bytes aleatórios, e nunca aparece na tela", () => {
    expect(chave).toContain("RandomNumberGenerator");
    expect(chave).toContain("New-Object byte[] 32");
    expect(chave).toContain("FISCAL_CHAVE_MESTRA=");
    expect(chave).not.toMatch(/Write-Host[^\n]*\$chave|Write-Output[^\n]*\$chave/);
  });
  it("não troca uma chave que já existe (as cópias das notas só abrem com a chave de antes) e exige o loja.env", () => {
    expect(chave).toContain("Select-String");
    expect(chave).toMatch(/já tem|ja tem/i);
    expect(chave).toContain("Test-Path");
    expect(chave).toContain("loja.env");
  });
  it("uma linha da chave vazia ou inválida não conta como chave: o script para e explica, sem sobrescrever", () => {
    expect(chave).toContain("32");
    expect(chave).toMatch(/vazia|inválida/);
  });
  it("recusa um loja.env em UTF-16 (o programa não o leria) e avisa se a leitura for aberta a todos os usuários", () => {
    expect(chave).toContain("255");
    expect(chave).toMatch(/UTF-16/);
    expect(chave).toMatch(/Users|Everyone/);
  });
  it("o roteiro de instalação manda rodar a chave fiscal e avisa quando já há um loja.env sem ela", () => {
    const ps = gerarRoteiro(padrao());
    expect(ps).toContain("chave-fiscal.ps1");
    expect(ps).toContain("FISCAL_CHAVE_MESTRA");
  });
  it("avisa para guardar uma cópia da chave fora do computador", () => {
    expect(chave).toMatch(/c[óo]pia/i);
  });
});

describe("validação", () => {
  it.each([
    ["serviço com espaço e aspas", { servico: 'Shine "PDV"' }],
    ["raiz relativa", { raiz: "ShinePDV" }],
    ["raiz com ..", { raiz: "C:\\a\\..\\b" }],
    ["caminho com variável", { backups: "C:\\%TEMP%\\x" }],
    ["conta de administrador", { contaDoServico: "BUILTIN\\Administrators" }],
    ["conta LocalSystem", { contaDoServico: "LocalSystem" }],
    ["tarefa começando por traço", { tarefa: "-x" }],
  ])("recusa %s", (_n, mudanca) => {
    expect(() => validarInstalacao({ ...padrao(), ...mudanca })).toThrow();
  });
  it("aceita conta virtual NT SERVICE", () => {
    expect(() => validarInstalacao({ ...padrao(), contaDoServico: "NT SERVICE\\ShinePDV" })).not.toThrow();
  });
});
