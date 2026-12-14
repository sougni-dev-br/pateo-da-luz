// Backup e restauração do banco da loja (plano docs/pdv/PLANO_ATUALIZACAO.md, PR U4). Os programas do PostgreSQL são
// trocados por um de mentira; a conferência com o PostgreSQL de verdade está em backup-da-loja.integracao.test.ts.
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { conferirBackup, conferirVersaoDosProgramas, fazerBackup, listarBackups, type Dependencias } from "../backup/backup.js";
import { executarBackup } from "../backup/comando.js";
import { configDoBackup } from "../backup/configuracao.js";
import { ambienteDoPg, conexaoDe, programaDoPg } from "../backup/conexao.js";
import { criarBackupDiario } from "../backup/diario.js";
import { ErroDeBackup, esconderAvisos, limpar, type Executar } from "../backup/executar.js";
import { conferirScriptDeRestauracao, descreverMovimento, restaurarBackup, type Movimento } from "../backup/restaurar.js";
import { escolherParaApagar } from "../backup/retencao.js";
import type { InfoDoBackup, Motivo } from "../backup/tipos.js";

const SENHA_DO_BANCO = "senha-do-banco-de-teste";
const URL_DO_BANCO = `postgresql://pdv:${SENHA_DO_BANCO}@127.0.0.1:5433/pdv_loja`;
const raiz = mkdtempSync(join(tmpdir(), "pdv-backup-"));
afterAll(() => rmSync(raiz, { recursive: true, force: true }));

type Chamada = { programa: string; args: string[]; env: NodeJS.ProcessEnv };
let n = 0;
let chamadas: Chamada[];
let falhas: { dump?: string; lista?: string; restore?: string; listaVazia?: boolean; versaoDoBanco?: string };
let relogio: Date;
let scriptGerado: string;
const SCRIPT_BOM = "--\n-- PostgreSQL database dump\n--\n\n\\restrict k3y\nSELECT 1;\n\\unrestrict k3y\n";

/** pg_dump de mentira: escreve o arquivo que recebeu em --file. */
const executar: Executar = async (programa, args, env) => {
  // No Windows o programa leva ".exe"; o teste vale nos dois.
  programa = programa.replace(/\.exe$/, "");
  chamadas.push({ programa, args, env });
  if (programa === "psql") {
    if (falhas.restore) throw new ErroDeBackup(falhas.restore);
    return "";
  }
  if (programa === "pg_dump") {
    if (falhas.dump) throw new ErroDeBackup(falhas.dump);
    writeFileSync(args[args.indexOf("--file") + 1], `conteúdo do banco ${chamadas.length}`);
    return "";
  }
  if (args.includes("--list")) {
    if (falhas.lista) throw new ErroDeBackup(falhas.lista);
    return falhas.listaVazia ? "  \n" : `; Archive created\n; Dumped from database version: ${falhas.versaoDoBanco ?? "16.4"}\n; Dumped by pg_dump version: 16.4\n3; 1259 TABLE public pedido\n`;
  }
  if (args.includes("--file")) {
    writeFileSync(args[args.indexOf("--file") + 1], scriptGerado);
    return "";
  }
  if (falhas.restore) throw new ErroDeBackup(falhas.restore);
  return "";
};

let pasta: string;
let copia: string;
const montar = (extra: Partial<Dependencias> = {}, comCopia = true): Dependencias => ({
  config: { pasta, copia: comCopia ? copia : null },
  databaseUrl: URL_DO_BANCO,
  versaoDoPrograma: "1.2.0",
  executar,
  agora: () => relogio,
  espacoLivre: async () => 10 * 1024 ** 3,
  tamanhoDoBanco: async () => 100 * 1024 ** 2,
  env: { PATH: "x" },
  ...extra,
});

beforeEach(() => {
  n += 1;
  pasta = join(raiz, `backups-${n}`);
  copia = join(raiz, `copia-${n}`);
  chamadas = [];
  falhas = {};
  scriptGerado = SCRIPT_BOM;
  relogio = new Date("2026-01-10T15:30:45.000Z");
});

describe("conexão com o banco", () => {
  it("separa a senha, que vai por variável de ambiente e nunca na linha de comando", () => {
    const c = conexaoDe("postgresql://pdv:p%40ss%2Fx@db.local:5433/pdv_loja?schema=public");
    expect(c).toEqual({ host: "db.local", porta: "5433", usuario: "pdv", senha: "p@ss/x", banco: "pdv_loja" });
    const env = ambienteDoPg(c, { PGOPTIONS: "-c algo", PATH: "x" });
    expect(env).toMatchObject({ PGPASSWORD: "p@ss/x", PGHOST: "db.local", PGDATABASE: "pdv_loja", PATH: "x" });
    expect(env.PGOPTIONS).toBeUndefined();
  });

  it("recusa endereço que não é de PostgreSQL", () => {
    expect(() => conexaoDe("mysql://x/y")).toThrow(/PostgreSQL/);
    expect(() => conexaoDe("não é endereço")).toThrow(/válido/);
    expect(() => conexaoDe("postgresql://u:p@h")).toThrow(/qual banco/);
  });

  it("acha os programas na pasta do PostgreSQL da loja ou no PATH", () => {
    expect(programaDoPg("pg_dump", { PDV_PG_BIN: "C:\\PG\\bin" }, "win32")).toBe("C:\\PG\\bin\\pg_dump.exe");
    expect(programaDoPg("pg_restore", { PDV_PG_BIN: "/usr/lib/postgresql/16/bin/" }, "linux")).toBe("/usr/lib/postgresql/16/bin/pg_restore");
    expect(programaDoPg("pg_dump", {}, "win32")).toBe("pg_dump.exe");
  });

  it("a mensagem de erro sai sem a senha e cortada", () => {
    expect(limpar(`falhou com ${SENHA_DO_BANCO} no meio`, SENHA_DO_BANCO)).toBe("falhou com *** no meio");
    expect(limpar("x".repeat(1000), "")).toHaveLength(300);
  });
});

describe("fazer o backup", () => {
  it("grava o dump conferido, com a informação ao lado, somente leitura", async () => {
    const { info, copia: situacaoDaCopia } = await fazerBackup("diario", montar());

    expect(info).toMatchObject({ arquivo: "shine-pdv-20260110T153045Z-diario.dump", criadoEm: "2026-01-10T15:30:45.000Z", motivo: "diario", versaoDoPrograma: "1.2.0" });
    expect(info.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(pasta, info.arquivo), "utf8")).toMatch(/conteúdo do banco/);
    expect(readdirSync(pasta).sort()).toEqual([info.arquivo, `${info.arquivo}.json`]);
    expect(situacaoDaCopia).toBe("ok");
    // Somente leitura (no Windows o Node só informa o bit de escrita).
    expect(() => writeFileSync(join(pasta, info.arquivo), "x")).toThrow();
  });

  it("confere o arquivo lendo-o com o pg_restore --list antes de aceitar", async () => {
    await fazerBackup("diario", montar());

    expect(chamadas.map((c) => [c.programa, c.args.includes("--list")])).toEqual([["pg_dump", false], ["pg_restore", true]]);
  });

  it("a senha nunca vai na linha de comando; vai no ambiente do programa", async () => {
    await fazerBackup("diario", montar());

    for (const c of chamadas) {
      expect(JSON.stringify(c.args)).not.toContain(SENHA_DO_BANCO);
      expect(c.env.PGPASSWORD).toBe(SENHA_DO_BANCO);
    }
  });

  it("copia para o segundo meio e confere a cópia", async () => {
    const { info } = await fazerBackup("antes-de-atualizar", montar());

    expect(readFileSync(join(copia, info.arquivo))).toEqual(readFileSync(join(pasta, info.arquivo)));
    expect(existsSync(join(copia, `${info.arquivo}.json`))).toBe(true);
    expect((await listarBackups(copia))[0].sha256).toBe(info.sha256);
  });

  it("sem segundo meio configurado, diz que a cópia está desligada", async () => {
    expect((await fazerBackup("diario", montar({}, false))).copia).toBe("desligada");
  });

  it("segundo meio que falha não derruba o backup, mas é dito", async () => {
    // Um arquivo no lugar da pasta da cópia impede de criá-la.
    writeFileSync(join(raiz, `ocupado-${n}`), "x");
    const r = await fazerBackup("diario", montar({ config: { pasta, copia: join(raiz, `ocupado-${n}`, "dentro") } }));

    expect(r.copia).toBe("falhou");
    expect(existsSync(join(pasta, r.info.arquivo))).toBe(true);
  });

  it.each([
    ["pg_dump falha", { dump: "pg_dump não terminou: conexão recusada" }, /conexão recusada/],
    ["o arquivo não pode ser lido", { lista: "pg_restore não terminou: arquivo inválido" }, /inválido/],
    ["o backup sai vazio", { listaVazia: true }, /vazio/],
    ["os programas são de outra versão que o banco", { versaoDoBanco: "18.1" }, /versão 16 e o banco é da versão 18.*PDV_PG_BIN/],
  ])("%s: não fica backup nem sobra pela metade", async (_nome, falha, esperado) => {
    falhas = falha;

    await expect(fazerBackup("diario", montar())).rejects.toThrow(esperado);

    expect(readdirSync(pasta)).toEqual([]);
  });

  it("sem espaço para o banco e a folga, nem começa", async () => {
    await expect(fazerBackup("diario", montar({ espacoLivre: async () => 150 * 1024 ** 2 }))).rejects.toThrow(/espaço/);
    expect(chamadas).toEqual([]);
  });
});

describe("listar e conferir", () => {
  it("lista do mais novo para o mais velho e ignora o que está sem o dump ou ilegível", async () => {
    await fazerBackup("diario", montar());
    relogio = new Date("2026-01-11T15:30:45.000Z");
    const segundo = (await fazerBackup("diario", montar())).info;
    writeFileSync(join(pasta, "shine-pdv-20260112T000000Z-diario.dump.json"), "{ ilegível");
    chmodSync(join(pasta, segundo.arquivo), 0o666);

    expect((await listarBackups(pasta)).map((b) => b.criadoEm)).toEqual(["2026-01-11T15:30:45.000Z", "2026-01-10T15:30:45.000Z"]);
    rmSync(join(pasta, segundo.arquivo));
    expect(await listarBackups(pasta)).toHaveLength(1);
  });

  it("pasta que não existe é lista vazia", async () => {
    expect(await listarBackups(join(raiz, "nao-existe"))).toEqual([]);
  });

  it("confere o arquivo contra o que foi gravado e recusa o alterado ou o de nome estranho", async () => {
    const { info } = await fazerBackup("diario", montar());
    const d = montar();

    await expect(conferirBackup(pasta, info.arquivo, d)).resolves.toMatchObject({ arquivo: info.arquivo });
    await expect(conferirBackup(pasta, "../fora.dump", d)).rejects.toThrow(/inválido/);
    await expect(conferirBackup(pasta, "shine-pdv-20260101T000000Z-diario.dump", d)).rejects.toThrow(/Não achei/);
    chmodSync(join(pasta, info.arquivo), 0o666);
    writeFileSync(join(pasta, info.arquivo), "adulterado");
    await expect(conferirBackup(pasta, info.arquivo, d)).rejects.toThrow(/alterado ou está corrompido/);
  });
});

const info = (motivo: Motivo, dia: number): InfoDoBackup => ({
  formato: 1, arquivo: `shine-pdv-202601${String(dia).padStart(2, "0")}T000000Z-${motivo}.dump`, criadoEm: `2026-01-${String(dia).padStart(2, "0")}T00:00:00.000Z`, motivo, versaoDoPrograma: "1.0.0", tamanho: 1, sha256: "a".repeat(64),
});

describe("quantos backups guardar", () => {
  it("guarda os 14 diários mais novos e 5 de cada tipo de proteção", () => {
    const todos = [
      ...Array.from({ length: 20 }, (_, i) => info("diario", 28 - i)),
      ...Array.from({ length: 7 }, (_, i) => info("antes-de-atualizar", 9 - i)),
    ].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));

    const apagar = escolherParaApagar(todos);

    expect(apagar.filter((i) => i.motivo === "diario")).toHaveLength(6);
    expect(apagar.filter((i) => i.motivo === "antes-de-atualizar")).toHaveLength(2);
    expect(apagar.map((i) => i.criadoEm)).not.toContain("2026-01-28T00:00:00.000Z");
  });

  it("o mais novo de cada tipo nunca sai, mesmo com limite zero", () => {
    const todos = [info("diario", 3), info("antes-de-atualizar", 2), info("diario", 1)];
    expect(escolherParaApagar(todos, { diario: 0, "antes-de-atualizar": 0, "antes-de-restaurar": 0 })).toEqual([todos[2]]);
  });
});

describe("backup diário", () => {
  const horas = (h: number) => h * 60 * 60_000;

  it("faz o primeiro, não repete antes de 24 horas e repete depois", async () => {
    let agora = Date.parse("2026-01-10T15:30:45.000Z");
    const feitos: string[] = [];
    const conferir = criarBackupDiario({
      pasta,
      agora: () => agora,
      fazer: async () => {
        relogio = new Date(agora);
        const r = await fazerBackup("diario", montar());
        feitos.push(r.info.arquivo);
        return r;
      },
    });

    expect(await conferir()).toBe(true);
    agora += horas(23);
    expect(await conferir()).toBe(false);
    agora += horas(2);
    expect(await conferir()).toBe(true);
    expect(feitos).toHaveLength(2);
  });

  it("nunca lança: um backup que falha só registra e tenta na próxima hora", async () => {
    const conferir = criarBackupDiario({ pasta, agora: () => 0, fazer: async () => { throw new ErroDeBackup("disco cheio"); } });
    expect(await conferir()).toBe(false);
  });

  it("duas conferências ao mesmo tempo viram uma", async () => {
    let feitos = 0;
    const conferir = criarBackupDiario({
      pasta, agora: () => 0,
      fazer: async () => { feitos += 1; await new Promise((r) => setTimeout(r, 20)); throw new ErroDeBackup("x"); },
    });
    await Promise.all([conferir(), conferir()]);
    expect(feitos).toBe(1);
  });
});

const SEM_MOVIMENTO: Movimento = { pedidos: 0, pagamentos: 0, notas: 0, turnos: 0 };

describe("restaurar", () => {
  const preparar = async () => {
    const { info: feito } = await fazerBackup("antes-de-atualizar", montar());
    chamadas = [];
    relogio = new Date("2026-01-10T16:00:00.000Z");
    return feito;
  };

  it("guarda o estado de agora, restaura de uma vez só e diz onde ficou o estado anterior", async () => {
    const feito = await preparar();

    const r = await restaurarBackup(feito.arquivo, { ...montar(), contarMovimento: async () => SEM_MOVIMENTO });

    expect(r.restaurado.arquivo).toBe(feito.arquivo);
    expect(r.guardaDoEstadoAnterior.info.motivo).toBe("antes-de-restaurar");
    const gerouScript = chamadas.find((c) => c.programa === "pg_restore" && c.args.includes("--file"))!;
    expect(gerouScript.args.at(-1)).toMatch(/shine-restauracao-[^\\/]+[\\/]backup\.dump$/);
    // Aplica numa transação só: "apagar o schema e recriar" mais o conteúdo do backup. Nada de --clean, que deixaria
    // para trás o que foi criado depois do backup.
    const restaurou = chamadas.find((c) => c.programa === "psql")!;
    expect(restaurou.args).toEqual(expect.arrayContaining(["--single-transaction", "ON_ERROR_STOP=1"]));
    expect(restaurou.args.filter((a) => a === "--file")).toHaveLength(2);
    expect(JSON.stringify(chamadas.map((c) => c.args))).not.toContain("--clean");
    expect(JSON.stringify(restaurou.args)).not.toContain(SENHA_DO_BANCO);
    expect(readdirSync(pasta).filter((n) => n.startsWith(".restauracao"))).toEqual([]);
    // A ordem importa: o estado de agora é guardado ANTES de o banco ser trocado.
    const posicaoDoDump = chamadas.findIndex((c) => c.programa === "pg_dump");
    expect(posicaoDoDump).toBeGreaterThanOrEqual(0);
    expect(posicaoDoDump).toBeLessThan(chamadas.indexOf(restaurou));
  });

  it("recusa se entrou venda, pagamento, nota ou turno depois do backup, e diz o quê", async () => {
    const feito = await preparar();
    let desde: Date | null = null;

    const tentar = restaurarBackup(feito.arquivo, {
      ...montar(), contarMovimento: async (d) => { desde = d; return { pedidos: 3, pagamentos: 1, notas: 0, turnos: 1 }; },
    });

    await expect(tentar).rejects.toThrow(/3 pedidos, 1 pagamento, 1 turno/);
    await expect(tentar).rejects.toThrow(/Volte só o programa/);
    expect(desde).toEqual(new Date(feito.criadoEm));
    expect(chamadas.some((c) => c.programa === "pg_dump" || c.programa === "psql" || c.args.includes("--file"))).toBe(false);
  });

  it("recusa backup alterado antes de mexer no banco", async () => {
    const feito = await preparar();
    chmodSync(join(pasta, feito.arquivo), 0o666);
    writeFileSync(join(pasta, feito.arquivo), "adulterado");

    await expect(restaurarBackup(feito.arquivo, { ...montar(), contarMovimento: async () => SEM_MOVIMENTO })).rejects.toThrow(/corrompido/);
    expect(chamadas.some((c) => c.programa === "pg_dump")).toBe(false);
  });

  it("se a restauração falha no meio, o erro sobe, o script temporário some e o banco fica como estava (transação única)", async () => {
    const feito = await preparar();
    falhas = { restore: "psql não terminou: erro no meio" };

    await expect(restaurarBackup(feito.arquivo, { ...montar(), contarMovimento: async () => SEM_MOVIMENTO })).rejects.toThrow(/erro no meio/);
    expect(readdirSync(pasta).filter((n) => n.startsWith(".restauracao"))).toEqual([]);
  });

  it("recusa de novo, no último instante, se entrou venda enquanto guardava o estado de agora", async () => {
    const feito = await preparar();
    let chamadasDeContagem = 0;

    const tentar = restaurarBackup(feito.arquivo, {
      ...montar(), contarMovimento: async () => ({ ...SEM_MOVIMENTO, pedidos: ++chamadasDeContagem > 1 ? 1 : 0 }),
    });

    await expect(tentar).rejects.toThrow(/1 pedido/);
    expect(chamadas.some((c) => c.programa === "psql")).toBe(false);
    expect(readdirSync(pasta).filter((n) => n.startsWith(".restauracao"))).toEqual([]);
  });

  it("recusa backup cujo manifesto mente sobre a data (futuro ou diferente do nome)", async () => {
    const feito = await preparar();
    const manifesto = join(pasta, `${feito.arquivo}.json`);
    const original = readFileSync(manifesto, "utf8");
    for (const data of ["2099-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"]) {
      chmodSync(manifesto, 0o666);
      writeFileSync(manifesto, original.replace(feito.criadoEm, data));
      await expect(restaurarBackup(feito.arquivo, { ...montar(), contarMovimento: async () => SEM_MOVIMENTO })).rejects.toThrow(/Não achei/);
    }
  });

  it("restaura de uma cópia: o arquivo trocado depois da conferência não vale", async () => {
    const feito = await preparar();
    const d = montar({
      executar: async (programa, args, env) => {
        // Enquanto o estado atual é guardado, alguém troca o backup original.
        if (programa.includes("pg_dump")) {
          chmodSync(join(pasta, feito.arquivo), 0o666);
          writeFileSync(join(pasta, feito.arquivo), "trocado");
        }
        return executar(programa, args, env);
      },
    });

    await expect(restaurarBackup(feito.arquivo, { ...d, contarMovimento: async () => SEM_MOVIMENTO })).rejects.toThrow(/mudou durante/);
    expect(chamadas.some((c) => c.programa === "psql")).toBe(false);
  });

  it("descreve o movimento no singular e no plural", () => {
    expect(descreverMovimento({ pedidos: 1, pagamentos: 2, notas: 1, turnos: 0 })).toBe("1 pedido, 2 pagamentos, 1 nota fiscal");
  });
});

describe("script de restauração", () => {
  const conferir = async (conteudo: string) => {
    const arquivo = join(raiz, `script-${++n}.sql`);
    writeFileSync(arquivo, conteudo.startsWith("\\restrict") ? conteudo : `\\restrict k3y\n${conteudo}\\unrestrict k3y\n`);
    return conferirScriptDeRestauracao(arquivo);
  };

  it("aceita SQL comum, blocos COPY com dados estranhos, dentro do modo restrito", async () => {
    await expect(conferir("\\restrict abc123\nCREATE TABLE a(x text);\nCOPY public.a (x) FROM stdin;\n\\! não é comando, é dado\n\\N\n\\.\nSELECT 1;\n\\unrestrict abc123\n")).resolves.toBeUndefined();
  });

  it.each([
    ["comando de shell do psql", "CREATE TABLE a(x int);\n\\! calc.exe\n"],
    ["troca de banco", "\\connect outro\n"],
    ["saída para arquivo", "  \\o C:\\x.txt\n"],
    ["comando depois do fim do COPY", "COPY a (x) FROM stdin;\ndado\n\\.\n\\! calc.exe\n"],
    ["COPY para programa", "COPY a TO PROGRAM 'calc.exe';\n"],
  ])("recusa %s", async (_nome, conteudo) => {
    await expect(conferir(conteudo)).rejects.toThrow(/não é de dados/);
  });
});

describe("modo restrito do psql", () => {
  const conferir = async (conteudo: string) => {
    const arquivo = join(raiz, `script-${++n}.sql`);
    writeFileSync(arquivo, conteudo);
    return conferirScriptDeRestauracao(arquivo);
  };

  it.each([
    ["sem \\restrict (pg_restore antigo)", "-- dump\nSELECT 1;\n"],
    ["com SQL antes do \\restrict", "SELECT 1;\n\\restrict k\n\\unrestrict k\n"],
    ["que sai do modo restrito no meio", "\\restrict k\n\\unrestrict k\nSELECT 1;\n\\unrestrict k\n"],
    ["que não fecha o modo restrito", "\\restrict k\nSELECT 1;\n"],
    ["que fecha com outra chave", "\\restrict k\nSELECT 1;\n\\unrestrict x\n"],
  ])("recusa script %s", async (_nome, conteudo) => {
    await expect(conferir(conteudo)).rejects.toThrow(/Não vou restaurar/);
  });
});

describe("pasta protegida (só o atualizador e o administrador escrevem)", () => {
  let protegida: string;
  let segundaProtegida: string;
  const comProtegida = () => montar({ config: { pasta, copia, protegida: { pasta: protegida, copia: segundaProtegida } } });
  beforeEach(() => {
    protegida = join(raiz, `protegido-${n}`);
    segundaProtegida = join(raiz, `copia-protegida-${n}`);
  });

  it("guarda o antes-de-atualizar nela e na segunda cópia dela; o diário segue na pasta do programa", async () => {
    const { info: antes } = await fazerBackup("antes-de-atualizar", comProtegida());
    const { info: diario } = await fazerBackup("diario", comProtegida());

    expect(readdirSync(protegida)).toContain(antes.arquivo);
    expect(readdirSync(segundaProtegida)).toContain(antes.arquivo);
    expect(readdirSync(pasta)).not.toContain(antes.arquivo);
    expect(readdirSync(pasta)).toContain(diario.arquivo);
    expect(readdirSync(copia)).not.toContain(antes.arquivo);
  });

  it("um antes-de-atualizar plantado na pasta do programa não vale", async () => {
    const { info } = await fazerBackup("antes-de-atualizar", montar({}, false));

    await expect(restaurarBackup(info.arquivo, { ...comProtegida(), contarMovimento: async () => SEM_MOVIMENTO })).rejects.toThrow(/Não achei/);
    expect(chamadas.some((c) => c.programa === "psql")).toBe(false);
  });

  it("os arquivos que o psql lê ficam fora da pasta que o programa escreve", async () => {
    const { info } = await fazerBackup("diario", comProtegida());
    chamadas = [];
    relogio = new Date("2026-01-10T16:00:00.000Z");

    await restaurarBackup(info.arquivo, { ...comProtegida(), contarMovimento: async () => SEM_MOVIMENTO });

    const lidos = chamadas.find((c) => c.programa === "psql")!.args.filter((_a, i, todos) => todos[i - 1] === "--file");
    expect(lidos).toHaveLength(2);
    for (const arquivo of lidos) expect(arquivo.startsWith(pasta)).toBe(false);
  });

  it("a configuração tira a pasta protegida da pasta de instalação", () => {
    const { config } = configDoBackup({ PDV_BACKUP_DIR: "/loja/backups", PDV_BACKUP_COPIA_DIR: "/d/copia", PDV_BACKUP_COPIA_PROTEGIDA_DIR: "/d/so-admin", PDV_INSTALACAO_DIR: "/loja" });
    expect(config?.protegida?.pasta.replace(/\\/g, "/")).toBe("/loja/protegido/backups");
    expect(config?.protegida?.copia).toBe("/d/so-admin");
    expect(configDoBackup({ PDV_BACKUP_DIR: "/loja/backups" }).config?.protegida).toBeUndefined();
  });
});

describe("comando de backup", () => {
  const saida: string[] = [];
  const rodar = (args: string[], { admin = true, dependencias = montar(), movimento = SEM_MOVIMENTO } = {}) => {
    saida.length = 0;
    return executarBackup(args, {
      dependencias, problemaDaConfiguracao: null, contarMovimento: async () => movimento, ehAdministrador: () => admin, escrever: (l) => saida.push(l),
    });
  };

  it("fazer: grava, aplica a retenção e informa o segundo meio", async () => {
    expect(await rodar(["fazer", "--motivo", "antes-de-atualizar"])).toBe(0);
    expect(saida.join("\n")).toMatch(/Backup feito: shine-pdv-.*antes-de-atualizar\.dump/);
    expect(saida.join("\n")).toMatch(/segundo meio: conferida/);
  });

  it("fazer: segundo meio configurado que falhou devolve código 2, para o atualizador não seguir", async () => {
    writeFileSync(join(raiz, `ocupado2-${n}`), "x");
    const d = montar({ config: { pasta, copia: join(raiz, `ocupado2-${n}`, "dentro") } });

    expect(await rodar(["fazer"], { dependencias: d })).toBe(2);
    expect(saida.join("\n")).toMatch(/ATENÇÃO/);
  });

  it("fazer: motivo estranho é recusado", async () => {
    expect(await rodar(["fazer", "--motivo", "antes-de-restaurar"])).toBe(1);
    expect(await rodar(["fazer", "--motivo", "qualquer"])).toBe(1);
  });

  it("listar e conferir", async () => {
    await rodar(["fazer"]);
    const nome = (await listarBackups(pasta))[0].arquivo;

    expect(await rodar(["listar"])).toBe(0);
    expect(saida[0]).toContain(nome);
    expect(await rodar(["conferir", nome])).toBe(0);
    expect(saida.join("\n")).toMatch(/Backup inteiro/);
  });

  it("restaurar exige administrador e a confirmação", async () => {
    await rodar(["fazer"]);
    const nome = (await listarBackups(pasta))[0].arquivo;

    expect(await rodar(["restaurar", nome, "--confirmo"], { admin: false })).toBe(1);
    expect(saida.join("\n")).toMatch(/administrador/);
    expect(await rodar(["restaurar", nome])).toBe(1);
    expect(saida.join("\n")).toMatch(/--confirmo/);
    expect(await rodar(["restaurar", nome, "--confirmo"])).toBe(0);
    expect(saida.join("\n")).toMatch(/Banco restaurado/);
  });

  it("restaurar com movimento: código 1 e a explicação", async () => {
    await rodar(["fazer"]);
    const nome = (await listarBackups(pasta))[0].arquivo;

    expect(await rodar(["restaurar", nome, "--confirmo"], { movimento: { ...SEM_MOVIMENTO, pedidos: 2 } })).toBe(1);
    expect(saida.join("\n")).toMatch(/2 pedidos/);
  });

  it("sem backup configurado, diz como ligar; uso errado mostra a ajuda", async () => {
    expect(await rodar(["listar"], { dependencias: null as never })).toBe(1);
    expect(saida.join("\n")).toMatch(/PDV_BACKUP_DIR/);
    expect(await rodar(["conferir"])).toBe(1);
    expect(await rodar(["restaurar", "a", "b", "--confirmo"])).toBe(1);
    expect(await rodar(["voar"])).toBe(1);
    expect(saida[0]).toBe("Como usar:");
  });
});

describe("configuração do backup", () => {
  it("sem pasta, o backup fica desligado", () => {
    expect(configDoBackup({})).toEqual({ config: null, problema: null });
  });

  it("aceita pasta e segundo meio completos e diferentes", () => {
    expect(configDoBackup({ PDV_BACKUP_DIR: "D:\\Backups", PDV_BACKUP_COPIA_DIR: "E:\\Copia" }).config).toEqual({ pasta: "D:\\Backups", copia: "E:\\Copia" });
    expect(configDoBackup({ PDV_BACKUP_DIR: "D:\\Backups" }).config).toEqual({ pasta: "D:\\Backups", copia: null });
  });

  it.each([
    [{ PDV_BACKUP_DIR: "backups" }, /caminho completo/],
    [{ PDV_BACKUP_DIR: "D:\\B", PDV_BACKUP_COPIA_DIR: "copia" }, /COPIA_DIR precisa ser um caminho completo/],
    [{ PDV_BACKUP_DIR: "D:\\B", PDV_BACKUP_COPIA_DIR: "d:\\b\\" }, /outro lugar/],
  ])("recusa %j", (env, esperado) => {
    const r = configDoBackup(env);
    expect(r.config).toBeNull();
    expect(r.problema).toMatch(esperado);
  });
});


describe("versão dos programas do PostgreSQL (cabeçalho real do pg_restore --list)", () => {
  const cabecalho = (banco: string, programa: string) => `;\n; Archive created at 2026-12-11 16:59:38\n;     dbname: pdv\n;     Dumped from database version: ${banco}\n;     Dumped by pg_dump version: ${programa}\n;\n; Selected TOC Entries:\n`;
  it("recusa programa 18 com banco 16, como aconteceu na máquina de teste", () => {
    expect(() => conferirVersaoDosProgramas(cabecalho("16.15 (Debian 16.15-1.pgdg13+2)", "18.6"))).toThrow(/versão 18 e o banco é da versão 16/);
  });
  it("aceita versões iguais", () => {
    expect(() => conferirVersaoDosProgramas(cabecalho("16.15 (Debian 16.15-1.pgdg13+2)", "16.15"))).not.toThrow();
  });
  it("não deixa passar quando não consegue ler as versões", () => {
    expect(() => conferirVersaoDosProgramas("; sem cabecalho\n")).toThrow(/Não consegui ler/);
  });
});

describe("mensagem do psql sem o ruído dos avisos", () => {
  it("mostra o erro, não as centenas de NOTICE de antes", () => {
    const ruido = Array.from({ length: 60 }, (_, i) => `psql:limpar.sql:2: NOTICE:  drop cascades to table t${i}`).join("\n");
    const saida = `${ruido}\npsql:restauracao.sql:13: ERROR:  unrecognized configuration parameter "transaction_timeout"`;
    expect(esconderAvisos(saida)).toBe('psql:restauracao.sql:13: ERROR:  unrecognized configuration parameter "transaction_timeout"');
    expect(esconderAvisos("só\nNOTICE: x\ntexto")).toBe("só texto");
  });
});
