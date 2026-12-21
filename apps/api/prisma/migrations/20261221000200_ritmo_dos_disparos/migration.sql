-- Ritmo dos disparos (como na Aritana): agendamento, intervalo aleatório, horário, dias, limite diário, lotes e IA nas respostas.
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ(6);
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS pacing JSONB;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS next_at TIMESTAMPTZ(6);
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS day_date TEXT;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS day_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS batch_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS ai_on_reply BOOLEAN NOT NULL DEFAULT true;
