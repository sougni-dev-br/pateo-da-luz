-- PDV, relatórios (docs/pdv/PLANO_RELATORIOS.md §5): chave nova "pdv-relatorios" nas permissões de papel e de pessoa.
-- Só alarga a restrição: nenhuma linha muda e ninguém ganha acesso.
ALTER TABLE "PdvPapelPermissao" DROP CONSTRAINT "PdvPapelPermissao_chave_check";
ALTER TABLE "PdvPapelPermissao" ADD CONSTRAINT "PdvPapelPermissao_chave_check"
  CHECK ("chave" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros', 'pdv-fiscal', 'pdv-relatorios'));
ALTER TABLE "PdvPessoaPermissao" DROP CONSTRAINT "PdvPessoaPermissao_chave_check";
ALTER TABLE "PdvPessoaPermissao" ADD CONSTRAINT "PdvPessoaPermissao_chave_check"
  CHECK ("chave" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros', 'pdv-fiscal', 'pdv-relatorios'));
