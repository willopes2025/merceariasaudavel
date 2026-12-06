-- Suporte: chamados abertos pela equipe da loja, que vão para o Hub da Wide (hub.wideic.com) pela ponte (HUB_CHAVE).
CREATE TABLE "support_ticket" (
  "id" TEXT PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "number" SERIAL,
  "subject" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'duvida',
  "urgent" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'enviando',
  "hub_number" INTEGER,
  "hub_token" TEXT,
  "hub_synced_at" TIMESTAMPTZ(6),
  "created_by" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX "support_ticket_tenant_idx" ON "support_ticket"("tenant_id", "created_at");
CREATE TABLE "support_message" (
  "id" TEXT PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "ticket_id" TEXT NOT NULL REFERENCES "support_ticket"("id") ON DELETE CASCADE,
  "author" TEXT NOT NULL,
  "name" TEXT,
  "text" TEXT NOT NULL,
  "sent_to_hub" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX "support_message_ticket_idx" ON "support_message"("ticket_id", "created_at");

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['support_ticket','support_message'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ((SELECT app_tenant_visible(tenant_id::text))) WITH CHECK (tenant_id::text = current_setting(''app.tenant_id'', true))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO mercearia_app', t);
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE "support_ticket_number_seq" TO mercearia_app;
