-- Previsão x real nas contas a pagar e a receber, e as parcelas de um mesmo lançamento (para excluir uma ou todas).
ALTER TABLE "payable" ADD COLUMN "forecast" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "payable" ADD COLUMN "group_id" TEXT;
ALTER TABLE "payable" ADD COLUMN "installment" INTEGER;
ALTER TABLE "payable" ADD COLUMN "installments" INTEGER;
CREATE INDEX "payable_group_idx" ON "payable"("group_id");
ALTER TABLE "receivable" ADD COLUMN "forecast" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "receivable" ADD COLUMN "group_id" TEXT;
ALTER TABLE "receivable" ADD COLUMN "installment" INTEGER;
ALTER TABLE "receivable" ADD COLUMN "installments" INTEGER;
CREATE INDEX "receivable_group_idx" ON "receivable"("group_id");

-- Contas repetidas já lançadas ("Aluguel (2/12)"): mesmo lançamento = mesma pessoa, mesmo segundo e mesma descrição base.
UPDATE "payable" p SET
  "group_id" = md5(p.tenant_id || p.created_by_id || date_trunc('second', p.created_at)::text || regexp_replace(p.description, ' \((\d+)/(\d+)\)$', '')),
  "installment" = (regexp_match(p.description, ' \((\d+)/(\d+)\)$'))[1]::int,
  "installments" = (regexp_match(p.description, ' \((\d+)/(\d+)\)$'))[2]::int
WHERE p.description ~ ' \(\d+/\d+\)$' AND p.group_id IS NULL;
