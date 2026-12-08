-- Preferências de tela de cada pessoa do PDV (valem no ERP e em qualquer aparelho onde ela se identificar).
-- Sem linha = valores padrão; a linha nasce na primeira vez que a pessoa salva.
CREATE TABLE "PdvPreferencias" (
    "pessoaId" TEXT NOT NULL,
    "mostrarMesasLivres" BOOLEAN NOT NULL DEFAULT true,
    "atualizadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdvPreferencias_pkey" PRIMARY KEY ("pessoaId"),
    CONSTRAINT "PdvPreferencias_pessoaId_fkey" FOREIGN KEY ("pessoaId") REFERENCES "PdvPessoa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
