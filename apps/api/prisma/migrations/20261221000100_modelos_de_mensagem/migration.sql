-- Modelos de mensagem (texto + anexo) e anexo nos disparos / envios em lote.
CREATE TABLE IF NOT EXISTS "wa_template" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "media_kind" TEXT,
    "media_name" TEXT,
    "media_mime" TEXT,
    "media_data" BYTEA,
    "media_size" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "wa_template_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wa_template_tenant_id_name_idx" ON "wa_template"("tenant_id", "name");

ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS media_kind TEXT;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS media_name TEXT;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS media_mime TEXT;
ALTER TABLE broadcast ADD COLUMN IF NOT EXISTS media_data BYTEA;

ALTER TABLE wa_template ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON wa_template;
CREATE POLICY tenant_isolation ON wa_template
  USING ((SELECT app_tenant_visible(tenant_id::text)))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_template TO mercearia_app;
