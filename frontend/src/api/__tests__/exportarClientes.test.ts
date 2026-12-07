import { afterEach, describe, expect, test, vi } from "vitest";

import { salvarArquivo } from "../client";
import { exportarClientes } from "../customers";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("exportação de clientes", () => {
  test("pede em POST, com o filtro no corpo, e devolve o arquivo", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("a;b", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const arquivo = await exportarClientes({ tag: "vip" });
    expect(await arquivo.text()).toBe("a;b");
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toMatch(/\/customers\/export$/);
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ tag: "vip" }) });
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  });

  test("a mensagem de recusa do servidor chega a quem chamou", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: "Sem permissão." }), { status: 403 })));
    await expect(exportarClientes({})).rejects.toThrow("Sem permissão.");
  });

  test("sem rede, a mensagem é em português", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(exportarClientes({})).rejects.toThrow("Não foi possível conectar ao servidor.");
  });

  test("salvar cria o link com o nome do arquivo e libera o endereço temporário", () => {
    const criar = vi.fn(() => "blob:teste");
    const liberar = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: criar, revokeObjectURL: liberar }));
    const clicado: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicado.push(this.download); });
    salvarArquivo(new Blob(["x"]), "lista.csv");
    expect(clicado).toEqual(["lista.csv"]);
    expect(liberar).toHaveBeenCalledWith("blob:teste");
  });
});
