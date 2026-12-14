// "A versão nova subiu?": o programa responde, diz a versão certa e o banco aceita consulta (plano §4.3).
export type Esperar = (ms: number) => Promise<void>;

type Opcoes = {
  url: string;
  buscar?: (url: string, tempoMs: number) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  bancoResponde: () => Promise<boolean>;
  esperar: Esperar;
  tentativas?: number;
  intervaloMs?: number;
};

export async function conferirSaude(versaoEsperada: string, { url, buscar = buscarComTempo, bancoResponde, esperar, tentativas = 30, intervaloMs = 2000 }: Opcoes): Promise<void> {
  let ultimo = "o programa não respondeu";
  for (let i = 0; i < tentativas; i++) {
    try {
      const resposta = await buscar(`${url}/api/health`, 5000);
      const corpo = (await resposta.json()) as { status?: string; versao?: string };
      if (!resposta.ok || corpo.status !== "ok") ultimo = "o programa respondeu com erro";
      else if (corpo.versao !== versaoEsperada) ultimo = `o programa que respondeu é da versão ${String(corpo.versao)}, não da ${versaoEsperada}`;
      else if (!(await bancoResponde())) ultimo = "o banco não respondeu a uma consulta";
      else return;
    } catch {
      ultimo = "o programa não respondeu";
    }
    if (i < tentativas - 1) await esperar(intervaloMs);
  }
  throw new Error(`A versão ${versaoEsperada} não ficou saudável: ${ultimo}.`);
}

async function buscarComTempo(url: string, tempoMs: number) {
  return fetch(url, { signal: AbortSignal.timeout(tempoMs) });
}
