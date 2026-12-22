import * as RadixDropdown from "@radix-ui/react-dropdown-menu";
import { ChevronDown, FileDown } from "lucide-react";
import { useState } from "react";
import type { PayrollListItem } from "../../api/client";
import "../../design-system/components/RowMenu.css";
import { type Escolha, gerarPdfFolhaMes, secoesDaFolha } from "./pdfFolhaMes";

type Props = {
  itens: PayrollListItem[]; year: number; month: number;
  /** Dia em que começa a 2ª quinzena (Configurações da folha). */
  inicioDaSegunda: number;
  onErro: (mensagem: string) => void;
};
type Opcao = { chave: Escolha; rotulo: string; vazia?: boolean };

/** "PDF": a folha completa do mês ou um tipo só (aparecem os que têm lançamento; o VT, sempre com as duas quinzenas). */
export function MenuPdfFolha({ itens, year, month, inicioDaSegunda, onErro }: Props) {
  const [gerando, setGerando] = useState(false);
  const secoes = secoesDaFolha(itens, inicioDaSegunda);
  const doVt = (chave: "VT_1" | "VT_2") => secoes.find((s) => s.chave === chave)?.itens.length ?? 0;
  const vt1 = doVt("VT_1");
  const vt2 = doVt("VT_2");
  const opcoesVt: Opcao[] = vt1 + vt2 === 0 ? [] : [
    { chave: "VT_1", rotulo: `VT 1ª quinzena (${vt1})`, vazia: vt1 === 0 },
    { chave: "VT_2", rotulo: `VT 2ª quinzena (${vt2})`, vazia: vt2 === 0 },
    { chave: "VT", rotulo: `VT total (${vt1 + vt2})` },
  ];
  const opcoes: Opcao[] = [
    { chave: "TODAS", rotulo: `Folha completa (${itens.length})` },
    ...opcoesVt,
    ...secoes.filter((s) => s.chave !== "VT_1" && s.chave !== "VT_2").map((s) => ({ chave: s.chave, rotulo: `${s.titulo} (${s.itens.length})` })),
  ];

  async function gerar(secao: Escolha) {
    setGerando(true);
    try {
      await gerarPdfFolhaMes(itens, { year, month, secao, inicioDaSegunda });
    } catch (err) {
      onErro(`Erro ao gerar o PDF: ${err instanceof Error ? err.message : "tente de novo."}`);
    } finally {
      setGerando(false);
    }
  }

  return (
    <RadixDropdown.Root>
      <RadixDropdown.Trigger asChild>
        <button type="button" className="ds-button ds-button-md ds-button-secondary" disabled={gerando || itens.length === 0}
          title={itens.length === 0 ? "Sem lançamentos neste mês" : "Baixar em PDF os lançamentos do mês"}>
          <FileDown size={14} aria-hidden /> {gerando ? "Gerando…" : "PDF"} <ChevronDown size={14} aria-hidden />
        </button>
      </RadixDropdown.Trigger>
      <RadixDropdown.Portal>
        <RadixDropdown.Content className="ds-row-menu-content" align="end" sideOffset={4}>
          {opcoes.map((o) => (
            <RadixDropdown.Item key={o.chave} className="ds-row-menu-item" disabled={o.vazia} onSelect={() => void gerar(o.chave)}>
              {o.rotulo}
            </RadixDropdown.Item>
          ))}
        </RadixDropdown.Content>
      </RadixDropdown.Portal>
    </RadixDropdown.Root>
  );
}
