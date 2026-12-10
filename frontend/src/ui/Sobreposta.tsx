// Folha (celular) e Janela (tablet e PC). O Radix cuida de role="dialog", foco preso, Esc e da volta do foco
// ao botão que abriu.
import * as Radix from "@radix-ui/react-dialog";
import { ChevronDown, X } from "lucide-react";
import { useRef, type ReactNode } from "react";
import "./base";
import { Botao } from "./Botao";
import "./Sobreposta.css";

export type SobrepostaProps = {
  aberta: boolean;
  aoFechar: () => void;
  titulo: string;
  descricao?: ReactNode;
  children: ReactNode;
};

function Sobreposta({ tipo, aberta, aoFechar, titulo, descricao, children }: SobrepostaProps & { tipo: "folha" | "janela" }) {
  // Quem abriu é guardado na própria renderização, antes de o foco entrar na janela: sem um Trigger do Radix
  // (a abertura é controlada por quem usa), ele não saberia para onde voltar.
  const quemAbriu = useRef<HTMLElement | null>(null);
  const estavaAberta = useRef(false);
  if (aberta && !estavaAberta.current) quemAbriu.current = document.activeElement as HTMLElement | null;
  estavaAberta.current = aberta;
  return (
    <Radix.Root open={aberta} onOpenChange={(abrir) => { if (!abrir) aoFechar(); }}>
      <Radix.Portal>
        <Radix.Overlay className="sh-veu" />
        <Radix.Content
          className={`sh sh-sobreposta sh-sobreposta--${tipo}`} aria-modal="true"
          {...(descricao ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={(evento) => {
            // O teclado do PIN começa com o foco: no primeiro botão (o de fechar), o Enter fecharia a janela.
            const inicial = (evento.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-foco-inicial]");
            if (!inicial) return;
            evento.preventDefault();
            inicial.focus();
          }}
          onCloseAutoFocus={(evento) => { evento.preventDefault(); quemAbriu.current?.focus(); }}
        >
          {tipo === "folha" && <span className="sh-sobreposta__puxador" aria-hidden />}
          <div className="sh-sobreposta__topo">
            <div className="sh-sobreposta__titulos">
              <Radix.Title className="sh-disp sh-sobreposta__titulo">{titulo}</Radix.Title>
              {descricao && <Radix.Description className="sh-sobreposta__descricao">{descricao}</Radix.Description>}
            </div>
            <Botao
              variante="fantasma" onClick={aoFechar}
              aria-label={tipo === "folha" ? "Recolher" : "Fechar"}
              icone={tipo === "folha" ? <ChevronDown size={24} aria-hidden /> : <X size={24} aria-hidden />}
            />
          </div>
          <div className="sh-sobreposta__corpo">{children}</div>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

export const Folha = (props: SobrepostaProps) => <Sobreposta tipo="folha" {...props} />;
export const Janela = (props: SobrepostaProps) => <Sobreposta tipo="janela" {...props} />;
