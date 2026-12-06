-- Card do lead no varejo: campos do negócio (interesse, como conheceu, canal) e etiquetas.
ALTER TABLE "deal" ADD COLUMN "extra" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "deal" ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT '{}';
