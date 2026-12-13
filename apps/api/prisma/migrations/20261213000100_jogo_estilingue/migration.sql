-- Jogo do estilingue (/jogo): configuração da loja e partidas (cadastro, nível vencido e prêmio).

-- CreateTable
CREATE TABLE "game_settings" (
    "tenant_id" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "game_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "game_play" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "level_cleared" INTEGER NOT NULL DEFAULT 0,
    "level_tried" INTEGER NOT NULL DEFAULT 0,
    "prize_key" TEXT,
    "prize_name" TEXT,
    "prize_desc" TEXT,
    "code" TEXT,
    "valid_until" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "redeemed_at" TIMESTAMPTZ(6),
    "redeemed_by_id" TEXT,
    "gift_required" BOOLEAN NOT NULL DEFAULT false,
    "released_at" TIMESTAMPTZ(6),
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_play_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_gift" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "play_id" TEXT NOT NULL,
    "from_name" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "prize_name" TEXT NOT NULL,
    "prize_desc" TEXT,
    "code" TEXT NOT NULL,
    "valid_until" TIMESTAMPTZ(6) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6),
    "redeemed_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_gift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "game_gift_play_id_key" ON "game_gift"("play_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_gift_tenant_code_key" ON "game_gift"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "game_gift_tenant_created_idx" ON "game_gift"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "game_gift_tenant_phone_idx" ON "game_gift"("tenant_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "game_play_tenant_code_key" ON "game_play"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "game_play_tenant_created_idx" ON "game_play"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "game_play_tenant_phone_idx" ON "game_play"("tenant_id", "phone", "created_at");


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game_settings', 'game_play', 'game_gift'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING ((SELECT app_tenant_visible(tenant_id::text)))
      WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO mercearia_app', t);
  END LOOP;
END $$;

ALTER TABLE game_play ADD CONSTRAINT game_play_levels_check CHECK (level_cleared BETWEEN 0 AND 4 AND level_tried BETWEEN 0 AND 4 AND level_cleared <= level_tried);
ALTER TABLE game_play ADD CONSTRAINT game_play_prize_check CHECK ((code IS NULL) = (prize_key IS NULL));
