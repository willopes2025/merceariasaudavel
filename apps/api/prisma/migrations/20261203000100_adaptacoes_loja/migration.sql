-- Adaptações para a Mercearia: taxa por parcelas, comissão por faixa, experiência, módulos, escala em ciclo, loja e feriado anual.
ALTER TABLE "payment_method" ADD COLUMN "installment_fees" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "payment_method" ADD COLUMN "max_installments" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "cash_movement" ADD COLUMN "installments" INTEGER NOT NULL DEFAULT 1;

-- Comissão por faixa de meta e módulos ligados/desligados.
ALTER TABLE "tenant_setting" ADD COLUMN "commission_config" JSONB;
ALTER TABLE "tenant_setting" ADD COLUMN "modules" JSONB;

-- Contrato de experiência.
ALTER TABLE "employee" DROP CONSTRAINT IF EXISTS "employee_contract_check";
ALTER TABLE "employee" ADD CONSTRAINT "employee_contract_check" CHECK ("contract" IN ('clt','experiencia','estagio','pj','autonomo','socio'));
ALTER TABLE "employee" ADD COLUMN "experience_end" DATE;

-- Escala em ciclo de várias semanas (folga em rodízio).
ALTER TABLE "work_schedule" ADD COLUMN "cycle_start" DATE;

-- Loja: inscrição estadual e e-mail. Feriado que se repete todo ano.
ALTER TABLE "store" ADD COLUMN "state_registration" TEXT;
ALTER TABLE "store" ADD COLUMN "email" TEXT;
ALTER TABLE "holiday" ADD COLUMN "recurring" BOOLEAN NOT NULL DEFAULT false;
