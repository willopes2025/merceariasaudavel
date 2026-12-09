-- Esqueci a senha: código enviado ao WhatsApp e/ou e-mail de recuperação da empresa (Configurações › Recuperação de senha).
ALTER TABLE "tenant_setting" ADD COLUMN IF NOT EXISTS "recovery_phone" TEXT;
ALTER TABLE "tenant_setting" ADD COLUMN IF NOT EXISTS "recovery_email" TEXT;

CREATE TABLE IF NOT EXISTS "password_reset" (
  "id" TEXT PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "user_id" TEXT NOT NULL REFERENCES "app_user"("id") ON DELETE CASCADE,
  "code_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "password_reset_user_idx" ON "password_reset"("user_id", "created_at");
ALTER TABLE "password_reset" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "password_reset";
CREATE POLICY tenant_isolation ON "password_reset" USING ((SELECT app_tenant_visible(tenant_id::text))) WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "password_reset" TO mercearia_app;
