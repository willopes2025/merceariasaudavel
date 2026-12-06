-- Funil (CRM) no modelo da Aritana: funis com etapas, cards, linha do tempo, tarefas e gatilhos automáticos.
CREATE TABLE "funnel" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'outro' CHECK ("kind" IN ('atendimento','clientes','parceiros','outro')),
  "position" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "funnel_tenant_idx" ON "funnel"("tenant_id", "position");
-- Um funil instalado de cada tipo por empresa (o "outro" a equipe cria quantos quiser).
CREATE UNIQUE INDEX "funnel_tenant_kind_key" ON "funnel"("tenant_id", "kind") WHERE "kind" <> 'outro';

CREATE TABLE "funnel_stage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "funnel_id" TEXT NOT NULL REFERENCES "funnel"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#8a9bb0',
  "position" INTEGER NOT NULL DEFAULT 0,
  "outcome" TEXT NOT NULL DEFAULT 'aberta' CHECK ("outcome" IN ('aberta','ganho','perdido')),
  "key" TEXT
);
CREATE INDEX "funnel_stage_funnel_idx" ON "funnel_stage"("funnel_id", "position");

CREATE TABLE "deal" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "funnel_id" TEXT NOT NULL REFERENCES "funnel"("id") ON DELETE CASCADE,
  "stage_id" TEXT NOT NULL REFERENCES "funnel_stage"("id"),
  "title" TEXT NOT NULL,
  "phone" TEXT,
  "customer_id" TEXT REFERENCES "customer"("id") ON DELETE SET NULL,
  "partner_id" TEXT REFERENCES "partner"("id") ON DELETE SET NULL,
  "conversation_id" TEXT REFERENCES "wa_conversation"("id") ON DELETE SET NULL,
  "assigned_to" TEXT REFERENCES "app_user"("id") ON DELETE SET NULL,
  "value" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'aberto' CHECK ("status" IN ('aberto','ganho','perdido')),
  "lost_reason" TEXT,
  "source" TEXT,
  "stage_entered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "deal_funnel_stage_idx" ON "deal"("funnel_id", "stage_id");
CREATE INDEX "deal_tenant_phone_idx" ON "deal"("tenant_id", "phone");
CREATE INDEX "deal_customer_idx" ON "deal"("customer_id");
CREATE INDEX "deal_partner_idx" ON "deal"("partner_id");

CREATE TABLE "deal_event" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "deal_id" TEXT NOT NULL REFERENCES "deal"("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('nota','etapa','sistema','gatilho','tarefa')),
  "text" TEXT NOT NULL,
  "user_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "deal_event_deal_idx" ON "deal_event"("deal_id", "created_at");

CREATE TABLE "deal_task" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "deal_id" TEXT NOT NULL REFERENCES "deal"("id") ON DELETE CASCADE,
  "title" TEXT NOT NULL,
  "due_at" TIMESTAMP(3),
  "assigned_to" TEXT REFERENCES "app_user"("id") ON DELETE SET NULL,
  "done_at" TIMESTAMP(3),
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "deal_task_open_idx" ON "deal_task"("tenant_id", "done_at", "due_at");

CREATE TABLE "funnel_trigger" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "funnel_id" TEXT NOT NULL REFERENCES "funnel"("id") ON DELETE CASCADE,
  "stage_id" TEXT REFERENCES "funnel_stage"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "event" TEXT NOT NULL CHECK ("event" IN ('card_criado','entrou_etapa','sem_resposta')),
  "hours" INTEGER,
  "actions" JSONB NOT NULL DEFAULT '[]',
  "active" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "funnel_trigger_tenant_idx" ON "funnel_trigger"("tenant_id", "event", "active");

CREATE TABLE "trigger_run" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" TEXT NOT NULL REFERENCES "tenant"("id"),
  "trigger_id" TEXT NOT NULL REFERENCES "funnel_trigger"("id") ON DELETE CASCADE,
  "deal_id" TEXT NOT NULL REFERENCES "deal"("id") ON DELETE CASCADE,
  "stage_id" TEXT,
  "step" INTEGER NOT NULL DEFAULT 0,
  "run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'pendente' CHECK ("status" IN ('pendente','feito','cancelado','erro')),
  "error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "trigger_run_pending_idx" ON "trigger_run"("status", "run_at");
CREATE INDEX "trigger_run_deal_idx" ON "trigger_run"("trigger_id", "deal_id", "created_at");

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['funnel','funnel_stage','deal','deal_event','deal_task','funnel_trigger','trigger_run'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ((SELECT app_tenant_visible(tenant_id::text))) WITH CHECK (tenant_id::text = current_setting(''app.tenant_id'', true))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO mercearia_app', t);
  END LOOP;
END $$;
