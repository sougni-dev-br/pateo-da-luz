import { useState, type FormEvent } from "react";
import { saveEventEdition, type EventEditionDetail } from "../../../api/client";
import { Alert, Button, TextField } from "../../../design-system";

// O número da edição vive no nome ("22ª Feira…"). A planilha antiga nem sempre trazia; aqui se completa.
export function NomeDaEdicao({ edicao, onSalvo }: { edicao: EventEditionDetail; onSalvo: () => void }) {
  const [nome, setNome] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  if (nome === null) {
    return <button type="button" className="evt-link evt-link-pequeno" onClick={() => setNome(edicao.title)}>Alterar nome ou número da edição</button>;
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      // O servidor grava a edição inteira: o que não muda vai junto, senão seria apagado.
      const { announcedAudience, floor, contact, notes } = edicao;
      await saveEventEdition(edicao.id, { title: nome!.trim(), announcedAudience, floor, contact, notes });
      setNome(null);
      onSalvo();
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="evt-form" onSubmit={salvar}>
      <TextField label="Nome desta edição" value={nome} required minLength={2} maxLength={200} placeholder="22ª Feira de Exemplo" onChange={(e) => setNome(e.target.value)} />
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="evt-form-acoes">
        <Button variant="secondary" size="sm" onClick={() => { setNome(null); setErro(null); }}>Cancelar</Button>
        <Button type="submit" size="sm" disabled={salvando}>{salvando ? "Salvando…" : "Salvar nome"}</Button>
      </div>
    </form>
  );
}
