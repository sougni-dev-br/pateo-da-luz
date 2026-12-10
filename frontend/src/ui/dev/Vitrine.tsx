// /dev/componentes: todos os componentes e estados do sistema Faísca. Só existe no servidor de desenvolvimento.
import { Banknote, CreditCard, Lock, Plus, QrCode, SlidersHorizontal, UtensilsCrossed } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Aviso, BarraTopo, Botao, BotaoAtendente, BotaoDoTopo, Campo, CampoCodigo, ChipStatus, Folha, FormaPagamentoTile,
  Janela, Logotipo, MesaTile, Passo, Seletor, Simbolo, TecladoPIN
} from "..";
import "./Vitrine.css";

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="sh-vitrine__secao">
      <h2>{titulo}</h2>
      <div className="sh-vitrine__linha">{children}</div>
    </section>
  );
}

const FORMAS = [
  { rotulo: "Dinheiro", icone: <Banknote size={24} aria-hidden /> },
  { rotulo: "Crédito", icone: <CreditCard size={24} aria-hidden /> },
  { rotulo: "Débito", icone: <CreditCard size={24} aria-hidden /> },
  { rotulo: "Pix", icone: <QrCode size={24} aria-hidden /> },
  { rotulo: "Vale-refeição", icone: <UtensilsCrossed size={24} aria-hidden /> },
  { rotulo: "Vale-alimentação", icone: <UtensilsCrossed size={24} aria-hidden /> }
];

export default function Vitrine() {
  const [codigo, setCodigo] = useState("ABCD-EF23");
  const [turno, setTurno] = useState<"1" | "2">("2");
  const [quantidade, setQuantidade] = useState(1);
  const [forma, setForma] = useState("Dinheiro");
  const [atendente, setAtendente] = useState("Bruno Lima");
  const [aberta, setAberta] = useState<"folha" | "janela" | null>(null);
  const [pin, setPin] = useState("");

  return (
    <main className="sh sh-vitrine">
      <BarraTopo titulo="Restaurante Modelo" subtitulo="1º turno · aberto às 11:02"
        acoes={<BotaoDoTopo rotulo="Abrir Gestão" icone={<SlidersHorizontal size={22} aria-hidden />} aoClicar={() => {}} />} />
      <BarraTopo titulo="Mesa 12" subtitulo="2 pessoas" aoVoltar={() => {}}
        chips={<><ChipStatus situacao="internet-ok" /><ChipStatus situacao="sefaz-ok" /></>} />

      <Secao titulo="Marca">
        <Logotipo />
        <Simbolo tamanho={32} rotulo="Shine PDV, símbolo pequeno" />
      </Secao>

      <Secao titulo="Botões">
        <Botao>Primário</Botao>
        <Botao variante="secundario">Secundário</Botao>
        <Botao variante="escuro">Escuro</Botao>
        <Botao variante="perigo">Perigo</Botao>
        <Botao variante="fantasma">Fantasma</Botao>
        <Botao disabled>Desabilitado</Botao>
        <Botao tamanho="g">G · 56</Botao>
        <Botao tamanho="xg" icone={<Lock size={24} aria-hidden />}>XG · 64</Botao>
        <Botao variante="secundario" aria-label="Adicionar observação" icone={<Plus size={22} aria-hidden />} />
      </Secao>

      <Secao titulo="Campos">
        <Campo rotulo="Fundo de troco" defaultValue="R$ 200,00" ajuda="Dinheiro que fica na gaveta." />
        <Campo rotulo="CPF na nota" defaultValue="123.456.789-0" erro="CPF incompleto: falta 1 dígito." />
        <Campo rotulo="Turno" defaultValue="1º turno · fechado" disabled />
        <CampoCodigo rotulo="Código de pareamento" valor={codigo} aoMudar={setCodigo} ajuda="8 letras ou números. O hífen entra sozinho." />
        <Seletor rotulo="Turno do Caixa Operacional Diário" valor={turno} aoMudar={setTurno}
          opcoes={[{ valor: "1", rotulo: "1º · fechado", bloqueada: true }, { valor: "2", rotulo: "2º turno" }]} />
        <Passo rotulo="quantidade" valor={quantidade} aoMudar={setQuantidade} />
      </Secao>

      <Secao titulo="Avisos e chips">
        <Aviso tom="sucesso" titulo="NFC-e autorizada">Nota enviada à SEFAZ.</Aviso>
        <Aviso tom="aviso" titulo="Sem internet: a venda segue">A nota sai em contingência.</Aviso>
        <Aviso tom="erro" titulo="Pagamento recusado">Tente outra forma de pagamento.</Aviso>
        <Aviso titulo="Impressora da cozinha sem papel">Os pedidos ficam guardados.</Aviso>
        <ChipStatus situacao="internet-ok" />
        <ChipStatus situacao="sefaz-ok" />
        <ChipStatus situacao="sem-internet" />
        <ChipStatus situacao="contingencia" naFila={3} />
        <ChipStatus situacao="sefaz-fora" />
      </Secao>

      <Secao titulo="Mesas">
        <MesaTile numero={7} situacao="livre" />
        <MesaTile numero={12} situacao="ocupada" detalhes={["41 min", "R$ 156,00"]} />
        <MesaTile numero={17} situacao="conta" />
      </Secao>

      <Secao titulo="Pagamento">
        {FORMAS.map((f) => (
          <FormaPagamentoTile key={f.rotulo} {...f} selecionada={forma === f.rotulo} aoEscolher={() => setForma(f.rotulo)} />
        ))}
      </Secao>

      <Secao titulo="Atendentes">
        {["Ana Souza", "Bruno Lima", "Carla"].map((nome) => (
          <BotaoAtendente key={nome} nome={nome} selecionado={atendente === nome} onClick={() => setAtendente(nome)} />
        ))}
      </Secao>

      <Secao titulo="Folha, janela e PIN">
        <Botao variante="secundario" onClick={() => setAberta("folha")}>Abrir folha</Botao>
        <Botao variante="secundario" onClick={() => setAberta("janela")}>Abrir janela</Botao>
      </Secao>
      <Folha aberta={aberta === "folha"} aoFechar={() => { setAberta(null); setPin(""); }} titulo="PIN do gerente" descricao="Para abrir o caixa do 2º turno.">
        <TecladoPIN valor={pin} aoMudar={setPin} aoConfirmar={() => setAberta(null)} />
      </Folha>
      <Janela aberta={aberta === "janela"} aoFechar={() => { setAberta(null); setPin(""); }} titulo="PIN do gerente" descricao="Para abrir o caixa do 2º turno.">
        <TecladoPIN valor={pin} aoMudar={setPin} aoConfirmar={() => setAberta(null)} />
      </Janela>
    </main>
  );
}
