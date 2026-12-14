import { useEffect, useState, type FormEvent } from "react";

import { aparelhoPdv, type EuDoAparelho, type Identificado } from "../../api/pdv";
import { Aviso, Botao, BotaoAtendente, Campo, CampoCodigo, Painel, TAMANHO_DO_PIN as TAMANHO, TecladoPIN } from "../../ui";
import "./entrada.css";

type Props = {
  pessoas: EuDoAparelho["pessoas"];
  /** Pode recusar (sem permissão para a rotina escolhida): a mensagem aparece aqui. */
  aoIdentificar: (quem: Identificado) => void | Promise<void>;
  /** Presente quando a grade cobre a tela toda e é a única saída para o menu. */
  aoVoltar?: () => void;
  /** Sobre a tela de atendimento (a janela venceu): o rascunho continua lá embaixo. */
  sobreposta?: boolean;
};

/**
 * "Quem vai atender?": a pessoa toca no próprio nome e digita a senha do PDV (6 dígitos).
 * A senha fica só aqui, em memória, e é apagada ao errar, ao trocar de nome e ao entrar.
 */
export function GradeDeIdentificacao({ pessoas, aoIdentificar, sobreposta = false, aoVoltar }: Props) {
  const [escolhida, setEscolhida] = useState<EuDoAparelho["pessoas"][number] | null>(null);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const escolher = (pessoa: EuDoAparelho["pessoas"][number] | null) => { setEscolhida(pessoa); setSenha(""); setErro(null); setAviso(null); };

  async function entrar(digitada = senha) {
    if (!escolhida || digitada.length !== TAMANHO || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      await aoIdentificar(await aparelhoPdv.identificar(escolhida.id, digitada));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setSenha("");
      setEnviando(false);
    }
  }

  // Ao completar 6 dígitos, entra sem precisar de outro toque.
  useEffect(() => { if (senha.length === TAMANHO) void entrar(senha); }, [senha]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      className={sobreposta ? "sh sh-quem-por-cima" : "sh"}
      role={sobreposta ? "dialog" : undefined} aria-modal={sobreposta || undefined} aria-labelledby={sobreposta ? "sh-quem-titulo" : undefined}
    >
      <section className="sh-quem">
        <h1 id="sh-quem-titulo" className="sh-disp sh-titulo">Quem vai atender?</h1>
        <p>{sobreposta ? "O que estava na tela continua aqui. Identifique-se para seguir." : "Toque no seu nome para começar."}</p>
        {pessoas.length === 0 ? (
          <Aviso tom="aviso" titulo="Ninguém com senha do PDV">
            Cada pessoa define a própria senha no ERP, em PDV › Turno do caixa, ou aqui com um código de cadastro de senha
            que o gestor gera em Cadastros do PDV › Pessoas e papéis. Precisa poder vender no PDV.
          </Aviso>
        ) : (
          <div className="sh-quem__grade">
            {pessoas.map((p) => (
              <BotaoAtendente
                key={p.id} nome={p.nome} disabled={p.bloqueada} onClick={() => escolher(p)}
                nota={p.bloqueada ? "Senha bloqueada por alguns minutos" : p.cadastrarSenha ? "Cadastrar senha com o código do gestor" : undefined}
              />
            ))}
          </div>
        )}
        {aoVoltar && <Botao variante="secundario" onClick={aoVoltar}>Voltar ao menu</Botao>}
      </section>
      <Painel
        aberta={Boolean(escolhida)} aoFechar={() => { if (!enviando) escolher(null); }} titulo={escolhida?.nome ?? ""}
        descricao={escolhida?.cadastrarSenha ? "Primeira senha neste PDV." : "Digite a sua senha do PDV."}
      >
        {escolhida?.cadastrarSenha ? (
          <CadastroPorCodigo pessoa={escolhida} aoVoltar={() => escolher(null)}
            aoCadastrar={() => { escolher({ ...escolhida, cadastrarSenha: false }); setAviso("Senha cadastrada. Digite-a agora para entrar."); }} />
        ) : escolhida && (
          <div className="sh-senha">
            {aviso && <Aviso tom="sucesso" titulo={aviso} />}
            {erro && <Aviso tom="erro" titulo={erro} />}
            <TecladoPIN valor={senha} aoMudar={setSenha} aoConfirmar={() => void entrar()} ocupado={enviando} automatico />
            <Botao variante="secundario" cheio onClick={() => escolher(null)} disabled={enviando}>Não sou {escolhida.nome}</Botao>
          </div>
        )}
      </Painel>
    </div>
  );
}

/** Antes do primeiro turno (loja recém-instalada) não há quem abra o caixa: o gestor cadastra a senha aqui mesmo. */
export function PrimeiroAcesso({ pessoas, aoCadastrar }: { pessoas: EuDoAparelho["pessoas"]; aoCadastrar: () => void }) {
  const [escolhida, setEscolhida] = useState<EuDoAparelho["pessoas"][number] | null>(null);
  if (pessoas.length === 0) return null;
  return (
    <section className="sh-quem">
      <h2 className="sh-disp sh-titulo">Primeiro acesso</h2>
      <p>Tem um código de senha? Toque no seu nome.</p>
      <div className="sh-quem__grade">
        {pessoas.map((p) => <BotaoAtendente key={p.id} nome={p.nome} onClick={() => setEscolhida(p)} />)}
      </div>
      <Painel aberta={Boolean(escolhida)} aoFechar={() => setEscolhida(null)} titulo={escolhida?.nome ?? ""} descricao="Primeira senha neste PDV.">
        {escolhida && (
          <CadastroPorCodigo pessoa={escolhida} aoVoltar={() => setEscolhida(null)} aoCadastrar={() => { setEscolhida(null); aoCadastrar(); }} />
        )}
      </Painel>
    </section>
  );
}

const SO_DIGITOS = (valor: string) => valor.replace(/\D/g, "").slice(0, TAMANHO);

/**
 * Primeira senha sem o ERP (A1 §8.4): o código que o gestor gerou para ESTA pessoa e a senha nova, duas vezes.
 * Não identifica: depois a pessoa entra com a senha, como todo mundo. Código e senha ficam só aqui, em memória.
 */
function CadastroPorCodigo({ pessoa, aoCadastrar, aoVoltar }: { pessoa: EuDoAparelho["pessoas"][number]; aoCadastrar: () => void; aoVoltar: () => void }) {
  const [codigo, setCodigo] = useState("");
  const [nova, setNova] = useState("");
  const [repetida, setRepetida] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function cadastrar(e: FormEvent) {
    e.preventDefault();
    if (nova !== repetida) return setErro("As duas senhas não são iguais.");
    setEnviando(true);
    setErro(null);
    try {
      await aparelhoPdv.usarCodigoSenha(pessoa.id, codigo, nova);
      aoCadastrar();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível cadastrar a senha.");
      setNova("");
      setRepetida("");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="sh-senha" onSubmit={cadastrar} autoComplete="off">
      <p>Digite o código que o gestor gerou para você e escolha a sua senha do PDV (6 dígitos, sem sequências, repetições nem datas).</p>
      <CampoCodigo rotulo="Código do gestor" valor={codigo} aoMudar={setCodigo} placeholder="ABCD-EF23" autoFocus />
      <Campo rotulo="Nova senha" type="password" autoComplete="new-password" inputMode="numeric" value={nova} onChange={(e) => setNova(SO_DIGITOS(e.target.value))} />
      <Campo rotulo="Repita a nova senha" type="password" autoComplete="new-password" inputMode="numeric" value={repetida} onChange={(e) => setRepetida(SO_DIGITOS(e.target.value))} />
      {erro && <Aviso tom="erro" titulo={erro} />}
      <Botao type="submit" tamanho="g" cheio disabled={enviando || codigo.replace("-", "").length !== 8 || nova.length !== TAMANHO || repetida.length !== TAMANHO}>
        {enviando ? "Cadastrando…" : "Cadastrar senha"}
      </Botao>
      <Botao variante="secundario" cheio onClick={aoVoltar} disabled={enviando}>Não sou {pessoa.nome}</Botao>
    </form>
  );
}
