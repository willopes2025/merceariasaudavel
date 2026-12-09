-- Agente de IA: quando não sabe, pergunta para alguém da loja pelo WhatsApp da marca e volta ao cliente com a resposta.
CREATE TABLE IF NOT EXISTS "wa_question" (
  "id" TEXT PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "number" SERIAL,
  "conversation_id" TEXT NOT NULL REFERENCES "wa_conversation"("id") ON DELETE CASCADE,
  "question" TEXT NOT NULL,
  "answer" TEXT,
  "asked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "answered_at" TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "wa_question_open_idx" ON "wa_question"("tenant_id", "answered_at", "asked_at");
ALTER TABLE "wa_question" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "wa_question";
CREATE POLICY tenant_isolation ON "wa_question" USING ((SELECT app_tenant_visible(tenant_id::text))) WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "wa_question" TO mercearia_app;
GRANT USAGE, SELECT ON SEQUENCE "wa_question_number_seq" TO mercearia_app;
