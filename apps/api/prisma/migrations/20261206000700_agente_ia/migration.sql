-- Agente de IA do WhatsApp: especialista da conversa, trocas, memória da cliente, pausa pela equipe e aviso fora do horário.
ALTER TABLE wa_conversation ADD COLUMN IF NOT EXISTS ai_specialist text;
ALTER TABLE wa_conversation ADD COLUMN IF NOT EXISTS ai_transfers integer NOT NULL DEFAULT 0;
ALTER TABLE wa_conversation ADD COLUMN IF NOT EXISTS ai_memory text;
ALTER TABLE wa_conversation ADD COLUMN IF NOT EXISTS ai_paused_by_human boolean NOT NULL DEFAULT false;
ALTER TABLE wa_conversation ADD COLUMN IF NOT EXISTS out_of_hours_at timestamptz;
