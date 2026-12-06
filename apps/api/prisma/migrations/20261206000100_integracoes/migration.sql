-- Integrações configuradas pela tela (chaves de API, SMTP, WhatsApp...). Segredos criptografados pela aplicação.
CREATE TABLE "integration_setting" (
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "key" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "secret" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" TEXT,
  PRIMARY KEY ("tenant_id", "key")
);
ALTER TABLE "integration_setting" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "integration_setting";
CREATE POLICY tenant_isolation ON "integration_setting" USING ((SELECT app_tenant_visible(tenant_id::text))) WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "integration_setting" TO mercearia_app;
