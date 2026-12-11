import { ChartColumn, ClipboardList, FileText, Settings, Users, UtensilsCrossed, Wallet, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { pdv, type AcaoPdv, type ChavePdv, type EstadoPdv } from "../../api/pdv";
import { Alert, Button, EmptyState } from "../../design-system";
import { AvisoDoEu } from "./AvisoDoEu";
import "./pdv.css";
import { useAcao } from "./useAcao";
import { useEuNoPdv } from "./useEuNoPdv";

type Pode = (chave: ChavePdv, acao: AcaoPdv) => boolean;
type Acesso = { chave: string; titulo: string; descricao: string; para: string; icone: LucideIcon; pode: (p: Pode) => boolean; principal?: boolean };

/** O que a tela inicial oferece, na ordem em que aparece. Cada bloco só aparece para quem pode abrir a tela de destino. */
export const ACESSOS: Acesso[] = [
  { chave: "vender", titulo: "PDV", descricao: "Mapa de mesas, balcão, lançamento e fechamento das contas.", para: "/pdv/vender", icone: UtensilsCrossed, pode: (p) => p("pdv", "view"), principal: true },
  { chave: "caixa", titulo: "Caixa", descricao: "Turno atual, conferência dos caixas, cupons fiscais do dia, resumos de faturamento enviados e rastreabilidade.", para: "/pdv/turno", icone: Wallet, pode: (p) => p("pdv-turno", "view") },
  { chave: "cadastros", titulo: "Cadastros", descricao: "Produtos, mesas, modificadores, tabelas de preço, pontos de caixa e terminais.", para: "/pdv/cadastros", icone: ClipboardList, pode: (p) => p("pdv-cadastros", "view") },
  { chave: "relatorios", titulo: "Relatórios", descricao: "O painel do dia: vendas, formas de pagamento, cancelamentos, descontos e cortesias.", para: "/pdv/relatorios", icone: ChartColumn, pode: (p) => p("pdv-relatorios", "view") },
  // A aba "Pessoas e papéis" só existe para quem administra os cadastros do PDV.
  { chave: "usuarios", titulo: "Pessoas e papéis", descricao: "Quem usa o PDV, o papel de cada pessoa, o que ela pode fazer e a senha.", para: "/pdv/cadastros?aba=pessoas", icone: Users, pode: (p) => p("pdv-cadastros", "admin") },
  { chave: "configuracoes", titulo: "Configurações", descricao: "Modo do caixa, taxa de serviço, desconto sem supervisor e venda por quilo.", para: "/pdv/cadastros?aba=configuracao", icone: Settings, pode: (p) => p("pdv-cadastros", "view") },
  { chave: "fiscal", titulo: "Fiscal", descricao: "Emitente, certificado digital, cadastro fiscal dos produtos, tributos e credenciadoras; liga e desliga a NFC-e.", para: "/pdv/fiscal", icone: FileText, pode: (p) => p("pdv-fiscal", "view") },
];

/** Uma linha sobre o caixa agora: aberto (turno e terminal), por conferir ou fechado. */
export function situacaoDoCaixa(estado: EstadoPdv): { texto: string; aberto: boolean } {
  if (estado.turno) {
    const terminal = estado.sessao ? ` · você está no ${estado.sessao.terminal.nome}` : "";
    return { texto: `Caixa aberto · ${estado.turno.numero}º turno${terminal}`, aberto: true };
  }
  const n = estado.turnosEmConferencia.length;
  if (n > 0) return { texto: n === 1 ? "Caixa fechado · 1 turno por conferir" : `Caixa fechado · ${n} turnos por conferir`, aberto: false };
  return { texto: "Caixa fechado", aberto: false };
}

/** /pdv: a porta de entrada do PDV. Escolhe-se aqui o que abrir; a venda fica em /pdv/vender. */
export function InicioDoPdv() {
  // O que a pessoa vê vem da pessoa do PDV (GET /pdv/eu), não da permissão do ERP. Carregando: nenhum bloco.
  const quem = useEuNoPdv();
  const [estado, setEstado] = useState<EstadoPdv | null>(null);
  const { erro, rodar } = useAcao();
  const acessos = ACESSOS.filter((a) => a.pode(quem.pode));
  // O estado do caixa vem da rota do PDV: só quem pode vender consulta.
  const podeVer = acessos.some((a) => a.chave === "vender");

  const carregar = useCallback(() => rodar(async () => setEstado(await pdv.estado())), [rodar]);
  useEffect(() => { if (podeVer) void carregar(); }, [carregar, podeVer]);

  if (quem.erro) return <div className="pdv pdv-inicio"><AvisoDoEu erro={quem.erro} aoTentarDeNovo={() => void quem.recarregar()} /></div>;
  const situacao = estado ? situacaoDoCaixa(estado) : null;
  return (
    <div className="pdv pdv-inicio">
      <header className="pdv-inicio-topo">
        <h1>PDV</h1>
        {/* Sempre na página: o leitor de tela anuncia quando o texto chega. */}
        <p className={`pdv-inicio-situacao${situacao ? "" : " pdv-inicio-vazia"}${situacao?.aberto ? " pdv-inicio-aberto" : ""}`} role="status">{situacao?.texto ?? ""}</p>
      </header>
      {erro && <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void carregar()}>Tentar de novo</Button></Alert>}
      {quem.carregando && <p className="pdv-muted">Carregando…</p>}
      {!quem.carregando && acessos.length === 0 && (
        <EmptyState title="Nenhuma tela do PDV liberada" description="Peça a quem administra o PDV para liberar o seu papel em Pessoas e papéis." />
      )}
      {!quem.carregando && acessos.length > 0 && (
        <nav aria-label="Telas do PDV">
          <ul className="pdv-inicio-grade">
            {acessos.map(({ chave, titulo, descricao, para, icone: Icone, principal }) => (
              <li key={chave} className={principal ? "pdv-inicio-principal" : undefined}>
                <Link to={para} className="pdv-inicio-bloco">
                  <Icone size={principal ? 32 : 24} aria-hidden />
                  <strong>{titulo}</strong>
                  <span>{descricao}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
