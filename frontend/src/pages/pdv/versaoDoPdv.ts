// Depois de uma atualização na loja, o aparelho continua com as telas antigas até recarregar. O build das telas da
// loja leva a própria versão; quando o servidor informa outra, recarrega.
type Memoria = Pick<Storage, "getItem" | "setItem">;

const CHAVE = "pdv.recarregouPara";

export function criarVigiaDeVersao(recarregar: () => void, daTela: string | undefined, memoria: Memoria) {
  return (doServidor: string | undefined) => {
    if (!daTela || !doServidor || doServidor === daTela) return;
    // Se recarregar não trouxer as telas novas, tentar de novo viraria um laço.
    if (memoria.getItem(CHAVE) === doServidor) return;
    memoria.setItem(CHAVE, doServidor);
    recarregar();
  };
}

/** Só o build da loja leva a versão: no ERP o aparelho é publicado à parte e pode estar com o caixa aberto. */
export const VERSAO_DAS_TELAS: string | undefined = import.meta.env.VITE_PDV_VERSAO;

export const conferirVersaoDoPdv = criarVigiaDeVersao(() => window.location.reload(), VERSAO_DAS_TELAS, window.sessionStorage);
