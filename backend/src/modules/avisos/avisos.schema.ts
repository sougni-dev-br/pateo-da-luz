import { z } from "zod";

const PERFIS = ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"] as const;

// Só caminho do próprio sistema: "//dominio" e "/\dominio" o navegador trata como outro site.
const ENDERECO_INVALIDO = "Use um endereço interno do sistema, começando com /.";

// Segmentos "." e ".." (mesmo codificados) viram "//dominio" depois de normalizados.
const temSegmentoRelativo = (link: string) =>
  link.split(/[?#]/)[0].split("/").some((parte) => /^(\.|%2e){1,2}$/i.test(parte));

const rotaInterna = z.string().trim().max(300)
  .regex(/^\/(?![/\\])[^\s\\]*$/, ENDERECO_INVALIDO)
  .refine((link) => !temSegmentoRelativo(link), ENDERECO_INVALIDO);

export const paginacaoSchema = z.object({
  cursor: z.string().trim().min(1).max(60).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const vistoSchema = z.object({ dispensado: z.boolean().default(false) });

export const comunicadoSchema = z.object({
  title: z.string().trim().min(1, "Informe o título.").max(120),
  body: z.string().trim().min(1, "Escreva o texto.").max(2000),
  link: z.preprocess((valor) => (valor === "" ? null : valor), rotaInterna.nullish()),
  priority: z.enum(["NORMAL", "HIGHLIGHT", "CRITICAL"]),
  destino: z.discriminatedUnion("tipo", [
    z.object({ tipo: z.literal("todos") }),
    z.object({ tipo: z.literal("perfis"), perfis: z.array(z.enum(PERFIS)).min(1, "Escolha ao menos um perfil.") }),
    z.object({ tipo: z.literal("usuarios"), userIds: z.array(z.string().min(1).max(60)).min(1, "Escolha ao menos um usuário.").max(500) }),
  ]),
  expiresAt: z.coerce.date().refine((data) => data.getTime() > Date.now(), "A validade precisa ser no futuro.").nullish(),
  /** Identificador do envio, para um clique repetido não publicar duas vezes. */
  chave: z.string().trim().min(8).max(60).optional(),
});

export type NovoComunicado = z.infer<typeof comunicadoSchema>;
