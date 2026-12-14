// Como os programas do PostgreSQL (pg_dump, pg_restore) falam com o banco da loja. A senha vai SEMPRE por variável de
// ambiente do processo filho: na linha de comando ela apareceria na lista de processos do computador.
import { win32 } from "node:path";

export type Conexao = { host: string; porta: string; usuario: string; senha: string; banco: string };

export function conexaoDe(databaseUrl: string): Conexao {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL não é um endereço de banco válido.");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") throw new Error("DATABASE_URL precisa ser de um banco PostgreSQL.");
  const banco = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!banco) throw new Error("DATABASE_URL não diz qual banco usar.");
  return {
    host: url.hostname || "127.0.0.1",
    porta: url.port || "5432",
    usuario: decodeURIComponent(url.username),
    senha: decodeURIComponent(url.password),
    banco,
  };
}

/** O ambiente do processo filho: o do programa mais a conexão. `PGOPTIONS` e afins do computador não passam. */
export function ambienteDoPg(c: Conexao, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { PGOPTIONS: _opcoes, PGSERVICE: _servico, PGSERVICEFILE: _arquivo, ...resto } = base;
  return { ...resto, PGHOST: c.host, PGPORT: c.porta, PGUSER: c.usuario, PGPASSWORD: c.senha, PGDATABASE: c.banco, PGCONNECT_TIMEOUT: "15" };
}

/** `PDV_PG_BIN` é a pasta `bin` do PostgreSQL da loja; sem ela, vale o que estiver no PATH. */
export function programaDoPg(nome: "pg_dump" | "pg_restore" | "psql", env: NodeJS.ProcessEnv = process.env, plataforma = process.platform): string {
  const pasta = env.PDV_PG_BIN?.trim();
  const arquivo = plataforma === "win32" ? `${nome}.exe` : nome;
  if (!pasta) return arquivo;
  return plataforma === "win32" ? win32.join(pasta, arquivo) : `${pasta.replace(/\/+$/, "")}/${arquivo}`;
}
