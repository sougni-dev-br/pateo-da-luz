// Backup e restauração com o PostgreSQL de verdade (pg_dump e pg_restore na MESMA versão do banco), num servidor
// descartável: um contêiner postgres:16 criado só para o teste, com uma pasta do computador montada dentro dele.
// Sem o Docker ou sem a imagem postgres:16, o teste é pulado.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fazerBackup, listarBackups, type Dependencias } from "../backup/backup.js";
import { executarProgramaDoPg, type Executar } from "../backup/executar.js";
import { conferirScriptDeRestauracao, restaurarBackup } from "../backup/restaurar.js";

const IMAGEM = "postgres:16";
const temDocker = () => {
  try {
    execFileSync("docker", ["image", "inspect", IMAGEM], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const DOCKER = temDocker();

describe.skipIf(!DOCKER)("backup com o PostgreSQL de verdade", { timeout: 180_000 }, () => {
  const senhaDoServidor = randomUUID();
  const contenedor = `pdv-backup-u4-${Date.now()}`;
  const raiz = mkdtempSync(join(tmpdir(), "pdv-backup-real-"));
  const pasta = join(raiz, "backups");
  const copia = join(raiz, "copia");
  const nomeDoBanco = "pdv_backup_u4";
  const urlDoBanco = () => `postgresql://postgres:${senhaDoServidor}@127.0.0.1:5432/${nomeDoBanco}`;

  const noContenedor = (...args: string[]) => execFileSync("docker", ["exec", "-e", `PGPASSWORD=${senhaDoServidor}`, contenedor, ...args], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  const sql = (consulta: string) => noContenedor("psql", "-U", "postgres", "-d", nomeDoBanco, "--no-psqlrc", "-tA", "-c", consulta);

  /** Roda o programa do PostgreSQL DENTRO do contêiner, com os caminhos da pasta montada traduzidos. */
  const executar: Executar = (programa, args, env) => {
    const dentro = (valor: string) => (valor.startsWith(raiz) ? `/dump${valor.slice(raiz.length).replace(/\\/g, "/")}` : valor);
    const nome = programa.split(/[\\/]/).pop()!.replace(/\.exe$/, "");
    // `-e VAR` sem valor copia do ambiente do processo: a senha não aparece na linha de comando.
    const repassar = ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGCONNECT_TIMEOUT"].flatMap((v) => ["-e", v]);
    return executarProgramaDoPg("docker", ["exec", ...repassar, contenedor, nome, ...args.map(dentro)], env);
  };

  const dependencias = (): Dependencias => ({
    config: { pasta, copia },
    databaseUrl: urlDoBanco(),
    versaoDoPrograma: "1.2.0",
    executar,
    agora: () => new Date(),
    espacoLivre: async () => 10 * 1024 ** 3,
    tamanhoDoBanco: async () => 10 * 1024 ** 2,
    env: { ...process.env },
    // A temporária padrão fica fora da pasta montada no contêiner.
    pastaTemporaria: raiz,
  });

  beforeAll(() => {
    mkdirSync(pasta);
    execFileSync("docker", ["run", "-d", "--rm", "--name", contenedor, "-e", `POSTGRES_PASSWORD=${senhaDoServidor}`, "-v", `${raiz}:/dump`, IMAGEM], { stdio: "ignore" });
    for (let tentativa = 0; ; tentativa++) {
      try {
        // O servidor reinicia uma vez depois do initdb: só vale quando responde uma consulta de verdade.
        noContenedor("psql", "-U", "postgres", "-h", "127.0.0.1", "-tA", "-c", "select 1");
        break;
      } catch (erro) {
        if (tentativa > 60) throw erro;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      }
    }
    noContenedor("createdb", "-U", "postgres", "-h", "127.0.0.1", nomeDoBanco);
    sql("create table pedido(id int primary key, descricao text); insert into pedido values (1, 'original'), (2, 'original')");
  // Subir um PostgreSQL passa dos 10 s do padrão com a máquina ocupada.
  }, 120_000);

  afterAll(() => {
    try { execFileSync("docker", ["rm", "-f", contenedor], { stdio: "ignore" }); } catch { /* já saiu */ }
    rmSync(raiz, { recursive: true, force: true });
  });

  it("faz o backup, confere, e restaura o banco ao que era", async () => {
    const { info, copia: situacaoDaCopia } = await fazerBackup("antes-de-atualizar", dependencias());
    expect(situacaoDaCopia).toBe("ok");
    expect((await listarBackups(pasta))[0].sha256).toBe(info.sha256);

    // Depois do backup o banco muda (uma migration que deu errado, por exemplo).
    sql("update pedido set descricao = 'estragado'; insert into pedido values (3, 'novo'); create table sobra(x int)");
    expect(sql("select count(*) from pedido")).toBe("3");

    const r = await restaurarBackup(info.arquivo, { ...dependencias(), contarMovimento: async () => ({ pedidos: 0, pagamentos: 0, notas: 0, turnos: 0 }) });

    expect(sql("select string_agg(id || ':' || descricao, ',' order by id) from pedido")).toBe("1:original,2:original");
    expect(sql("select to_regclass('public.sobra') is null")).toBe("t");
    // O estado estragado ficou guardado: restaurar também tem volta.
    expect(r.guardaDoEstadoAnterior.info.motivo).toBe("antes-de-restaurar");
    expect(await listarBackups(pasta)).toHaveLength(2);
  });

  it("o estado guardado antes de restaurar traz de volta o que se tinha perdido", async () => {
    const { info } = await fazerBackup("diario", dependencias());
    sql("insert into pedido values (9, 'depois')");
    const { info: antesDeRestaurar } = await fazerBackup("antes-de-atualizar", dependencias());
    expect(sql("select count(*) from pedido")).toBe("3");

    await restaurarBackup(info.arquivo, { ...dependencias(), contarMovimento: async () => ({ pedidos: 0, pagamentos: 0, notas: 0, turnos: 0 }) });
    expect(sql("select count(*) from pedido")).toBe("2");
    // Desfaz a restauração.
    await restaurarBackup(antesDeRestaurar.arquivo, { ...dependencias(), contarMovimento: async () => ({ pedidos: 0, pagamentos: 0, notas: 0, turnos: 0 }) });
    expect(sql("select count(*) from pedido where id = 9")).toBe("1");
  });

  it("o script que o pg_restore gera entra em modo restrito, e nele o psql não roda comando de programa", async () => {
    const { info } = await fazerBackup("diario", dependencias());
    await executar("pg_restore", ["--no-owner", "--no-acl", "--file", join(pasta, "conferir.sql"), join(pasta, info.arquivo)], { ...process.env, PGPASSWORD: senhaDoServidor });
    const script = readFileSync(join(pasta, "conferir.sql"), "utf8");
    await expect(conferirScriptDeRestauracao(join(pasta, "conferir.sql"))).resolves.toBeUndefined();

    // O que um backup adulterado tentaria: um comando do psql no meio de uma linha, onde o filtro não olha.
    writeFileSync(join(pasta, "ataque.sql"), script.replace(/^(\\restrict .*)$/m, "$1\nSELECT 1; \\! touch /dump/invadido"));
    expect(() => noContenedor("psql", "-U", "postgres", "-d", nomeDoBanco, "--no-psqlrc", "--set", "ON_ERROR_STOP=1", "--file", "/dump/backups/ataque.sql")).toThrow();
    expect(existsSync(join(raiz, "invadido"))).toBe(false);

    // Controle: sem o modo restrito o mesmo comando rodaria; é ele que segura.
    writeFileSync(join(pasta, "sem-restricao.sql"), "SELECT 1; \\! touch /dump/invadido\n");
    noContenedor("psql", "-U", "postgres", "-d", nomeDoBanco, "--no-psqlrc", "--file", "/dump/backups/sem-restricao.sql");
    expect(existsSync(join(raiz, "invadido"))).toBe(true);
  });

  it("com movimento depois do backup, recusa e o banco segue intacto", async () => {
    const { info } = await fazerBackup("diario", dependencias());
    sql("insert into pedido values (10, 'vendido depois')");

    await expect(restaurarBackup(info.arquivo, { ...dependencias(), contarMovimento: async () => ({ pedidos: 1, pagamentos: 0, notas: 0, turnos: 0 }) })).rejects.toThrow(/1 pedido/);

    expect(sql("select count(*) from pedido where id = 10")).toBe("1");
  });

  it("banco que não responde: o erro sobe sem a senha e não sobra backup pela metade", async () => {
    const aviso = { ...dependencias(), databaseUrl: `postgresql://postgres:${senhaDoServidor}@127.0.0.1:5432/banco_que_nao_existe` };
    const antes = (await listarBackups(pasta)).length;

    const erro = await fazerBackup("diario", aviso).catch((e: Error) => e);

    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toMatch(/não terminou/);
    expect((erro as Error).message).not.toContain(senhaDoServidor);
    expect(await listarBackups(pasta)).toHaveLength(antes);
  });
});
