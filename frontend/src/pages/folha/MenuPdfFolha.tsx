import * as RadixDropdown from "@radix-ui/react-dropdown-menu";
import { ChevronDown, FileDown } from "lucide-react";
import { useState } from "react";
import type { PayrollListItem } from "../../api/client";
import "../../design-system/components/RowMenu.css";
import { type ChaveSecao, gerarPdfFolhaMes, secoesDaFolha } from "./pdfFolhaMes";

type Props = { itens: PayrollListItem[]; year: number; month: number; onErro: (mensagem: string) => void };

/** "PDF": a folha completa do mês ou um tipo só (aparecem os que têm lançamento). */
export function MenuPdfFolha({ itens, year, month, onErro }: Props) {
  const [gerando, setGerando] = useState(false);
  const secoes = secoesDaFolha(itens);
  const opcoes: Array<{ chave: ChaveSecao | "TODAS"; rotulo: string }> = [
    { chave: "TODAS", rotulo: `Folha completa (${itens.length})` },
    ...secoes.map((s) => ({ chave: s.chave, rotulo: `${s.titulo} (${s.itens.length})` })),
  ];

  async function gerar(secao: ChaveSecao | "TODAS") {
    setGerando(true);
    try {
      await gerarPdfFolhaMes(itens, { year, month, secao });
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
            <RadixDropdown.Item key={o.chave} className="ds-row-menu-item" onSelect={() => void gerar(o.chave)}>
              {o.rotulo}
            </RadixDropdown.Item>
          ))}
        </RadixDropdown.Content>
      </RadixDropdown.Portal>
    </RadixDropdown.Root>
  );
}
