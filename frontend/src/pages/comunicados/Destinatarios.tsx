import { useCallback, useEffect, useState } from "react";
import { destinatariosDoComunicado, type DestinatarioPossivel } from "../../api/avisos";
import { TextField } from "../../design-system";
import { normalizeSearchText } from "../../design-system/shell/SidebarNav";
import { PERFIS, type Formulario } from "./comunicadoForm";

type Props = { form: Formulario; onMudar: (parte: Partial<Formulario>) => void };

const alternar = <T,>(lista: T[], item: T) => lista.includes(item) ? lista.filter((x) => x !== item) : [...lista, item];

const TIPOS: Array<{ valor: Formulario["destino"]; nome: string }> = [
  { valor: "todos", nome: "Todos" },
  { valor: "perfis", nome: "Por perfil" },
  { valor: "usuarios", nome: "Usuários escolhidos" }
];

function EscolhaDeUsuarios({ escolhidos, onMudar }: { escolhidos: string[]; onMudar: (ids: string[]) => void }) {
  const [usuarios, setUsuarios] = useState<DestinatarioPossivel[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [busca, setBusca] = useState("");

  const carregar = useCallback(() => {
    setFalhou(false);
    destinatariosDoComunicado().then((resposta) => setUsuarios(resposta.usuarios)).catch(() => setFalhou(true));
  }, []);
  useEffect(carregar, [carregar]);

  if (falhou) {
    return (
      <p className="comunicados-nota" role="alert">
        Não foi possível carregar os usuários.{" "}
        <button type="button" className="avisos-ler-tudo" onClick={carregar}>Tentar novamente</button>
      </p>
    );
  }
  if (!usuarios) return <p className="comunicados-nota" role="status">Carregando usuários…</p>;

  const procurado = normalizeSearchText(busca);
  const visiveis = usuarios.filter((usuario) => normalizeSearchText(usuario.name).includes(procurado));

  return (
    <div className="comunicados-usuarios">
      <TextField label="Buscar usuário" type="search" value={busca} onChange={(evento) => setBusca(evento.target.value)} />
      <ul>
        {visiveis.map((usuario) => (
          <li key={usuario.id}>
            <label className="comunicados-opcao">
              <input type="checkbox" checked={escolhidos.includes(usuario.id)} onChange={() => onMudar(alternar(escolhidos, usuario.id))} />
              <span>{usuario.name}</span>
              <small>{PERFIS.find((perfil) => perfil.valor === usuario.role)?.nome}</small>
            </label>
          </li>
        ))}
        {visiveis.length === 0 && <li className="comunicados-nota">Nenhum usuário encontrado.</li>}
      </ul>
      <p className="comunicados-nota" role="status">{escolhidos.length} selecionado(s)</p>
    </div>
  );
}

export function Destinatarios({ form, onMudar }: Props) {
  return (
    <fieldset className="comunicados-grupo">
      <legend>Destinatários</legend>
      <div className="comunicados-linha">
        {TIPOS.map((tipo) => (
          <label key={tipo.valor} className="comunicados-chip">
            <input type="radio" name="destino" checked={form.destino === tipo.valor} onChange={() => onMudar({ destino: tipo.valor })} />
            <span>{tipo.nome}</span>
          </label>
        ))}
      </div>
      {form.destino === "perfis" && (
        <div className="comunicados-perfis">
          {PERFIS.map((perfil) => (
            <label key={perfil.valor} className="comunicados-opcao">
              <input type="checkbox" checked={form.perfis.includes(perfil.valor)} onChange={() => onMudar({ perfis: alternar(form.perfis, perfil.valor) })} />
              <span>{perfil.nome}</span>
            </label>
          ))}
        </div>
      )}
      {form.destino === "usuarios" && <EscolhaDeUsuarios escolhidos={form.usuarios} onMudar={(usuarios) => onMudar({ usuarios })} />}
    </fieldset>
  );
}
