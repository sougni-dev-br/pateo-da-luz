-- Tipo de reserva pedido depois dos dados iniciais. Só inclui; repetir não desfaz edições feitas na tela.
INSERT INTO "ReservationType" ("id", "name", "nameKey", "isEvent", "color", "defaultShift", "sortOrder", "updatedAt")
VALUES (gen_random_uuid()::text, 'Festival de pizzas', 'festival de pizzas', false, '#C62828', NULL, 10, CURRENT_TIMESTAMP)
ON CONFLICT ("nameKey") DO NOTHING;
