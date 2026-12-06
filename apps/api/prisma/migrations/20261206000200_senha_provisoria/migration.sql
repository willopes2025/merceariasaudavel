-- Senha provisória gerada pelo sistema: a pessoa troca no primeiro acesso.
ALTER TABLE "app_user" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "app_user" ADD COLUMN "password_changed_at" TIMESTAMP(3);
