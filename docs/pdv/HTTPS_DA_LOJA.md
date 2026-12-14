# HTTPS do servidor da loja (A3, PR (g), primeira parte)

Os aparelhos abrem o PDV em `https://<nome da loja>:3443`. Em HTTP o programa continua atendendo só o próprio computador.

## Configuração (`loja.env`, na raiz da instalação)

| Variável | Para quê | Padrão |
|---|---|---|
| `PDV_HTTPS_NOME` | Nome que os aparelhos usam (mais de um: separar por vírgula). **Sem ele a rede não abre.** | — |
| `PDV_HTTPS_PORTA` | Porta | 3443 |
| `PDV_HTTPS_CERT` | Certificado, em PEM, com a cadeia | `certificado\certificado.pem` |
| `PDV_HTTPS_CHAVE` | Chave privada, em PEM, sem senha | `certificado\chave.pem` |

A pasta `certificado\` só o administrador escreve; o programa lê. O programa relê os arquivos de hora em hora: trocar o certificado não exige reiniciar. Vencimento em 20 dias ou menos, vencimento passado e nome que não bate saem como aviso no registro. Arquivo ilegível ou chave de outro certificado: a rede não abre (ou fica o certificado anterior) e a venda no próprio computador segue.

## Travas

- Só responde a quem usa o nome configurado (o resto recebe 421).
- Certificado fiscal, CSC e emitente continuam só a partir do próprio computador.
- `X-Forwarded-For` é ignorado: o limite de tentativas vale pelo endereço da conexão.
- Firewall: só a porta 3443, só para a sub-rede local, só em rede Privada ou de Domínio.

## Instalação já feita

Rodar de novo o roteiro do administrador, ou criar a pasta `certificado\` com as mesmas permissões e a regra de firewall.

## Falta

- **Emitir e renovar o certificado.** Decidido em 14/12 (D-A3-3): certificado público, com um nome num domínio do dono do restaurante, por validação de DNS. A credencial guardada na loja só pode alterar o registro de validação daquele nome (§3.5 do plano). Falta definir o domínio e onde o DNS dele é administrado.
- Aviso do vencimento na tela da gestão.
- Registro do nome no roteador (§3.5 do plano) e teste com a internet desligada em cada tipo de aparelho.
