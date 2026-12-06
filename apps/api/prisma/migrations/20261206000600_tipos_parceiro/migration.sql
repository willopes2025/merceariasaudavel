-- Parceiros: mais profissões (não só nutricionista) e a especialidade escrita.
ALTER TABLE partner DROP CONSTRAINT IF EXISTS partner_kind_check;
ALTER TABLE partner ADD CONSTRAINT partner_kind_check CHECK (kind IN ('nutricionista', 'nutrologo', 'medico', 'personal', 'fisioterapeuta', 'esteticista', 'psicologo', 'academia', 'influenciador', 'cliente', 'outro'));
ALTER TABLE partner ADD COLUMN IF NOT EXISTS specialty text;
