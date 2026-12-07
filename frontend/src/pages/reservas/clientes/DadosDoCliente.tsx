import { MessageCircle, Pencil } from "lucide-react";
import type { ReactNode } from "react";

import type { ClienteCompleto } from "../../../api/customers";
import { Alert, Button } from "../../../design-system";
import { dataDoInstante, digitosDoTelefone, telefoneLegivel } from "../formato";
import { aniversario } from "./filtros";
import { Tags } from "./ListaDeClientes";

type Props = { cliente: ClienteCompleto; aviso: string | null; podeEditar: boolean; onEditar: () => void };

export function DadosDoCliente({ cliente: c, aviso, podeEditar, onEditar }: Props) {
  return (
    <section className="rs-secao" aria-labelledby="cl-dados-titulo">
      <div className="rs-secao-topo">
        <h3 id="cl-dados-titulo">Dados do cliente</h3>
        {podeEditar && <Button variant="secondary" size="sm" leadingIcon={<Pencil size={16} aria-hidden="true" />} onClick={onEditar}>Editar cliente</Button>}
      </div>
      {aviso && <Alert tone="success" role="status">{aviso}</Alert>}
      <dl className="rs-ficha">
        <Dado rotulo="Telefone">
          {telefoneLegivel(c.phone)}
          {c.phone && c.isWhatsapp && (
            <a className="ds-button ds-button-secondary ds-button-sm rs-link" href={`https://wa.me/${digitosDoTelefone(c.phone)}`} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={16} aria-hidden="true" /> Abrir WhatsApp
            </a>
          )}
        </Dado>
        <Dado rotulo="Segundo telefone">{telefoneLegivel(c.secondaryPhone)}</Dado>
        <Dado rotulo="E-mail">{c.email}</Dado>
        <Dado rotulo="Aniversário">{aniversario(c.birthDay, c.birthMonth, c.birthYear)}</Dado>
        <Dado rotulo="Cidade">{c.city}</Dado>
        <Dado rotulo="Bairro">{c.neighborhood}</Dado>
        <Dado rotulo="Empresa">{c.companyName}</Dado>
        <Dado rotulo="Origem">{c.source?.name}</Dado>
        <Dado rotulo="Tags">{c.tags.length > 0 && <Tags tags={c.tags} />}</Dado>
        <Dado rotulo="Observações">{c.notes}</Dado>
        <Dado rotulo="Cadastrado em">{dataDoInstante(c.createdAt)}</Dado>
      </dl>
    </section>
  );
}

/** Campo vazio não ocupa espaço na tela. */
function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div>
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </div>
  );
}
