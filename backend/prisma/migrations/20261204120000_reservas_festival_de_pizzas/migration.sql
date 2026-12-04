-- Tipo de reserva pedido depois dos dados iniciais; ordem 3 (empata com Happy Hour e vence pelo nome). Só inclui; repetir não desfaz edições feitas na tela.
INSERT INTO "ReservationType" ("id", "name", "nameKey", "isEvent", "color", "defaultShift", "sortOrder", "updatedAt")
VALUES (gen_random_uuid()::text, 'Festival de pizzas', 'festival de pizzas', false, '#C62828', NULL, 3, CURRENT_TIMESTAMP)
ON CONFLICT ("nameKey") DO NOTHING;
