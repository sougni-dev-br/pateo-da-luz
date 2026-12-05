const PRAZO_MS = 30_000;

/**
 * Recarregar sem o site no ar troca a lousa pela página de erro do navegador, de onde a TV não sai
 * sozinha. Só recarrega depois de o próprio site responder; devolve se recarregou.
 */
export async function recarregarSeOSiteResponder(recarregar: () => void = () => window.location.reload()): Promise<boolean> {
  const pedido = new AbortController();
  const prazo = window.setTimeout(() => pedido.abort(), PRAZO_MS);
  try {
    const resposta = await fetch(window.location.pathname, { cache: "no-store", signal: pedido.signal });
    // A raiz da aplicação distingue o site de uma página de portal da rede ou de manutenção.
    if (!resposta.ok || !(await resposta.text()).includes('id="root"')) return false;
  } catch {
    return false; // sem rede: quem chamou tenta de novo mais tarde
  } finally {
    window.clearTimeout(prazo);
  }
  recarregar();
  return true;
}
