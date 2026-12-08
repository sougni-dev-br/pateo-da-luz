// Copia os XSD oficiais da NFC-e para dist/ depois do tsc (o tsc não copia arquivos .xsd).
import { cpSync } from "node:fs";

cpSync("src/modules/fiscal/xsd", "dist/modules/fiscal/xsd", { recursive: true });
