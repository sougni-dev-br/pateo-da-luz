import type { OrigemDoCliente } from "../../../api/customers";
import { Select, Textarea, TextField } from "../../../design-system";
import { MESES } from "./filtros";
import type { ValoresDoCliente } from "./formulario";

type Props = { valores: ValoresDoCliente; origens: OrigemDoCliente[]; onMudar: (parte: Partial<ValoresDoCliente>) => void };
type CampoDeTexto = Exclude<keyof ValoresDoCliente, "whatsapp">;

export function CamposDoCliente({ valores, origens, onMudar }: Props) {
  const texto = (campo: CampoDeTexto) => ({ value: valores[campo], onChange: (e: { target: { value: string } }) => onMudar({ [campo]: e.target.value }) });
  return (
    <>
      <div className="rs-linha rs-linha--topo">
        <TextField label="Nome" maxLength={120} autoComplete="off" {...texto("nome")} />
        <TextField label="Telefone" type="tel" maxLength={40} autoComplete="off" {...texto("telefone")} />
        <TextField label="Segundo telefone" type="tel" maxLength={40} autoComplete="off" {...texto("telefone2")} />
        <TextField label="E-mail" type="email" maxLength={160} autoComplete="off" {...texto("email")} />
      </div>
      <label className="rs-marcar">
        <input type="checkbox" checked={valores.whatsapp} onChange={(e) => onMudar({ whatsapp: e.target.checked })} /> O telefone principal tem WhatsApp
      </label>
      <div className="cl-aniversario">
        <TextField label="Dia do aniversário" inputMode="numeric" maxLength={2} {...texto("dia")} />
        <Select label="Mês do aniversário" {...texto("mes")} options={[{ value: "", label: "—" }, ...MESES.map((nome, i) => ({ value: String(i + 1), label: nome }))]} />
        <TextField label="Ano (opcional)" inputMode="numeric" maxLength={4} {...texto("ano")} />
      </div>
      <div className="rs-linha">
        <TextField label="Cidade" maxLength={80} {...texto("cidade")} />
        <TextField label="Bairro" maxLength={80} {...texto("bairro")} />
        <TextField label="Empresa" maxLength={120} {...texto("empresa")} />
        <Select label="Origem" {...texto("origem")} options={[{ value: "", label: "Não informada" }, ...origens.map((o) => ({ value: o.id, label: o.name }))]} />
      </div>
      <TextField label="Tags" maxLength={900} hint="Separe por vírgula" {...texto("tags")} />
      <Textarea label="Observações" rows={3} maxLength={2000} {...texto("observacao")} />
    </>
  );
}
