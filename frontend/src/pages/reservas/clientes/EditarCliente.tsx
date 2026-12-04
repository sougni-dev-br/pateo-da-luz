import { useEffect, useState, type FormEvent } from "react";

import { editarCliente, type CadastroDoCliente, type ClienteCompleto, type OrigemDoCliente } from "../../../api/customers";
import { Button } from "../../../design-system";
import { useGravacao } from "../useGravacao";
import { CamposDoCliente } from "./CamposDoCliente";
import { FalhaNoCadastro } from "./FalhaNoCadastro";
import { dadosParaEnvio, oQueFalta, valoresDoCliente, type ValoresDoCliente } from "./formulario";

type Props = {
  cliente: ClienteCompleto;
  origens: OrigemDoCliente[];
  onPendente: (pendente: boolean) => void;
  onSalvou: (gravado: CadastroDoCliente) => void;
  onFechar: () => void;
  onRecarregar: () => void;
};

export function EditarCliente({ cliente, origens, onPendente, onSalvou, onFechar, onRecarregar }: Props) {
  const [inicial] = useState(() => valoresDoCliente(cliente));
  const [valores, setValores] = useState(inicial);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const pendente = JSON.stringify(valores) !== JSON.stringify(inicial);
  // A origem que o cliente já tem continua na lista, mesmo desativada no cadastro.
  const todas = cliente.source && !origens.some((o) => o.id === cliente.source?.id) ? [...origens, cliente.source] : origens;

  useEffect(() => {
    onPendente(pendente);
    return () => onPendente(false);
  }, [pendente, onPendente]);

  const mudar = (parte: Partial<ValoresDoCliente>) => {
    setValores((v) => ({ ...v, ...parte }));
    setFalha(null);
  };
  const salvar = (evento: FormEvent) => {
    evento.preventDefault();
    const falta = oQueFalta(valores, new Date().getFullYear());
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(() => editarCliente(cliente.id, { ...dadosParaEnvio(valores), updatedAt: cliente.updatedAt }), onSalvou);
  };
  const fechar = () => {
    if (!pendente || window.confirm("Fechar e perder o que foi alterado?")) onFechar();
  };

  return (
    <form className="rs-secao rs-form-edicao" aria-label="Editar cliente" onSubmit={salvar} noValidate>
      <h3>Editar cliente</h3>
      <fieldset className="rs-campos" disabled={gravando}>
        <CamposDoCliente valores={valores} origens={todas} onMudar={mudar} />
      </fieldset>
      <FalhaNoCadastro falha={falha} />
      <div className="rs-botoes rs-botoes--fim">
        {falha?.desatualizada && <Button variant="secondary" onClick={onRecarregar}>Carregar a versão atual</Button>}
        <Button variant="secondary" disabled={gravando} onClick={fechar}>Fechar sem salvar</Button>
        <Button type="submit" disabled={!pendente || gravando}>Salvar alterações</Button>
      </div>
    </form>
  );
}
