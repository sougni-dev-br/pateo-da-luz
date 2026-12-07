// Lista para campanhas (LGPD): o servidor manda só quem autorizou divulgação e registra quem baixou.
import { Download } from "lucide-react";
import { useEffect, useState } from "react";

import { salvarArquivo } from "../../../api/client";
import { exportarClientes, type FiltroDaExportacao } from "../../../api/customers";
import { Alert, Button } from "../../../design-system";
import { hojeLocalIso } from "../../../lib/datas";
import { mensagemDe } from "../useCarga";

const PERGUNTA = "Baixar a lista de clientes que autorizaram divulgação, com os filtros em uso? O arquivo tem dados pessoais e o download fica registrado.";

type Props = { filtro: FiltroDaExportacao; semAutorizados: boolean; vazia: boolean };

export function ExportarClientes({ filtro, semAutorizados, vazia }: Props) {
  const [gerando, setGerando] = useState(false);
  const [resultado, setResultado] = useState<{ erro: boolean; texto: string } | null>(null);
  // O aviso do arquivo anterior não fica ao lado de outra lista. O componente continua o mesmo: um
  // pedido em andamento segue travando o botão e ainda mostra a falha.
  const pedido = JSON.stringify(filtro);
  useEffect(() => setResultado(null), [pedido]);
  const exportar = async () => {
    if (!window.confirm(PERGUNTA)) return;
    setGerando(true);
    setResultado(null);
    try {
      salvarArquivo(await exportarClientes(filtro), `clientes-marketing-${hojeLocalIso()}.csv`);
      setResultado({ erro: false, texto: "Arquivo gerado: confira a pasta de downloads." });
    } catch (falha) {
      setResultado({ erro: true, texto: mensagemDe(falha, "Não consegui gerar o arquivo.") });
    } finally {
      setGerando(false);
    }
  };
  return (
    <div className="cl-exportar">
      <p className="rs-sub">
        {semAutorizados
          ? "Com o filtro “Não autorizou” não há o que exportar: o arquivo só leva quem autorizou divulgação."
          : "O arquivo leva somente quem autorizou divulgação, com os filtros em uso."}
      </p>
      <Button variant="secondary" size="sm" disabled={gerando || semAutorizados || vazia} onClick={exportar}>
        <Download size={16} aria-hidden="true" /> {gerando ? "Gerando…" : "Exportar CSV"}
      </Button>
      {resultado && <Alert tone={resultado.erro ? "error" : "success"} role={resultado.erro ? "alert" : "status"}>{resultado.texto}</Alert>}
    </div>
  );
}
