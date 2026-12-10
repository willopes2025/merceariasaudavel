-- A IA não volta sozinha (modo reserva) em conversa onde a equipe já escreveu.
UPDATE wa_conversation SET ai_paused_by_human = false WHERE ai_enabled = false AND ai_paused_by_human = true;
