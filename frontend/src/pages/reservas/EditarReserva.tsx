// Alteração da reserva e do sinal. Cliente e situação não mudam por aqui.
import { useEffect, useState, type FormEvent } from "react";

import { TURNOS, editarReserva, type Canal, type FichaDaReserva, type OpcoesDeReserva, type Turno } from "../../api/reservations";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, Select, Textarea, TextField } from "../../design-system";
import { hojeLocalIso } from "../../lib/datas";
import { hasPermission } from "../../lib/permissions";
import { CamposDeCobranca } from "./CamposDeCobranca";
import { SINAL_OCULTO } from "./cobranca";
import { Contador } from "./Contador";
import { edicaoParaEnvio, formasComADoSinal, oQueFaltaNaEdicao, valoresDaFicha, type ValoresDaEdicao } from "./edicao";
import { ROTULO_DO_CANAL, ROTULO_DO_TURNO } from "./formato";
import { useGravacao } from "./useGravacao";

type Props = {
  ficha: FichaDaReserva;
  opcoes: OpcoesDeReserva;
  onPendente: (pendente: boolean) => void;
  onSalvou: (ficha: FichaDaReserva) => void;
  onFechar: () => void;
  onRecarregar: () => void;
};

const MARCAS = [["cadeirao", "Cadeirão"], ["acessibilidade", "Acessibilidade"], ["bolo", "Traz bolo"], ["decoracao", "Precisa de decoração"]] as const;
const NENHUM = { value: "", label: "Não informado" };

/** O que está em uso continua na lista, mesmo desativado no cadastro. */
const comOAtual = (lista: Array<{ id: string; name: string; isActive: boolean }>, atual: { id: string; name: string } | null) => {
  const ativos = lista.filter((i) => i.isActive).map((i) => ({ value: i.id, label: i.name }));
  return atual && !ativos.some((i) => i.value === atual.id) ? [...ativos, { value: atual.id, label: atual.name }] : ativos;
};

export function EditarReserva({ ficha, opcoes, onPendente, onSalvou, onFechar, onRecarregar }: Props) {
  const { user } = useSession();
  const [inicial] = useState(() => valoresDaFicha(ficha));
  const [valores, setValores] = useState(inicial);
  // Vale o que a ficha trouxe quando o formulário abriu: é dela que os campos saíram.
  const [semSinal] = useState(() => ficha.depositHidden === true);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const hoje = hojeLocalIso();
  const pendente = JSON.stringify(valores) !== JSON.stringify(inicial);
  const remarcavel = ficha.status === "PRE_RESERVA" || ficha.status === "CONFIRMADA";
  // Em reserva com evento, mexer no sinal ou nas cortesias é mexer no valor do evento.
  const travarValores = ficha.eventStatus !== null && !hasPermission(user, "reservation-events-values", "edit");

  useEffect(() => {
    onPendente(pendente);
    return () => onPendente(false);
  }, [pendente, onPendente]);

  const mudar = (parte: Partial<ValoresDaEdicao>) => {
    setValores((v) => ({ ...v, ...parte }));
    setFalha(null);
  };
  const texto = (campo: "chegada" | "mesas" | "ocasiao" | "contatoNome" | "contatoTelefone" | "restricoes" | "observacao" | "data") =>
    ({ value: valores[campo], onChange: (e: { target: { value: string } }) => mudar({ [campo]: e.target.value }) });

  const salvar = (evento: FormEvent) => {
    evento.preventDefault();
    const falta = oQueFaltaNaEdicao(valores, hoje);
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(() => editarReserva(ficha.id, edicaoParaEnvio(valores, ficha.updatedAt, semSinal)), onSalvou);
  };
  const fechar = () => {
    if (!pendente || window.confirm("Fechar e perder o que foi alterado?")) onFechar();
  };

  return (
    <form className="rs-secao rs-form-edicao" aria-label="Editar reserva" onSubmit={salvar} noValidate>
      <h3>Editar reserva</h3>
      <fieldset className="rs-campos" disabled={gravando}>
      <div className="rs-linha">
        <Select label="Tipo" value={valores.tipo} onChange={(e) => mudar({ tipo: e.target.value })} options={comOAtual(opcoes.types, ficha.type)} />
        <TextField label="Data" type="date" disabled={!remarcavel} {...texto("data")} />
        <Select label="Turno" disabled={!remarcavel} value={valores.turno} onChange={(e) => mudar({ turno: e.target.value as Turno })}
          options={TURNOS.map((t) => ({ value: t, label: ROTULO_DO_TURNO[t] }))} />
        <TextField label="Hora de chegada" type="time" {...texto("chegada")} />
      </div>
      {!remarcavel && <p className="rs-sub">Data e turno só mudam em pré-reserva ou confirmada.</p>}
      <div className="rs-contadores">
        <Contador rotulo="Adultos" valor={valores.adultos} onChange={(adultos) => mudar({ adultos })} />
        <Contador rotulo="Crianças pagantes" valor={valores.pagantes} onChange={(pagantes) => mudar({ pagantes })} />
        <Contador rotulo="Crianças isentas" valor={valores.isentas} onChange={(isentas) => mudar({ isentas })} />
      </div>
      <div className="rs-linha">
        <Select label="Ambiente" value={valores.ambiente} onChange={(e) => mudar({ ambiente: e.target.value })} options={[NENHUM, ...comOAtual(opcoes.areas, ficha.area)]} />
        <TextField label="Mesas" maxLength={60} {...texto("mesas")} />
        <Select label="Canal" value={valores.canal} onChange={(e) => mudar({ canal: e.target.value as Canal | "" })}
          options={[NENHUM, ...opcoes.channels.map((c) => ({ value: c, label: ROTULO_DO_CANAL[c] }))]} />
        <TextField label="Ocasião" maxLength={120} {...texto("ocasiao")} />
        <TextField label="Contato no local" maxLength={120} {...texto("contatoNome")} />
        <TextField label="Telefone do contato no local" type="tel" maxLength={30} {...texto("contatoTelefone")} />
      </div>
      <TextField label="Restrições alimentares" maxLength={500} {...texto("restricoes")} />
      <div className="rs-marcas">
        {MARCAS.map(([campo, rotulo]) => (
          <label key={campo} className="rs-marcar">
            <input type="checkbox" checked={valores[campo]} onChange={(e) => mudar({ [campo]: e.target.checked })} /> {rotulo}
          </label>
        ))}
      </div>
      <Textarea label="Observações" rows={3} maxLength={2000} {...texto("observacao")} />
      {travarValores && <Alert tone="info">Esta reserva tem evento: sinal e cortesias só quem edita os valores de Eventos altera.</Alert>}
      {semSinal && <Alert tone="info">{SINAL_OCULTO} O que está registrado é mantido ao salvar.</Alert>}
      <CamposDeCobranca valores={valores} hoje={hoje} formas={formasComADoSinal(opcoes.paymentMethods, ficha)} onMudar={mudar} travarValores={travarValores} semSinal={semSinal} />
      </fieldset>
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
      <div className="rs-botoes rs-botoes--fim">
        {falha?.desatualizada && <Button variant="secondary" onClick={onRecarregar}>Carregar a versão atual</Button>}
        <Button variant="secondary" disabled={gravando} onClick={fechar}>Fechar sem salvar</Button>
        <Button type="submit" disabled={!pendente || gravando}>Salvar alterações</Button>
      </div>
    </form>
  );
}
