-- Migration 0005: Fase 0 — Integridade contabilística, SAF-T (AO) v1.01_01 XSD,
-- Terceiros (Clientes/Fornecedores), bloqueio de períodos sobrepostos, segregação
-- de funções e recuperação segura de palavra-passe.

-- 1. Escritórios: NIF da entidade produtora do software e segregação de funções
ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS producer_nif TEXT NOT NULL DEFAULT '';

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS enforce_segregation_of_duties BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Empresas: Conservatória / Registo Comercial e município; remover defaults fictícios
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS commercial_registry TEXT NOT NULL DEFAULT '';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS municipality TEXT NOT NULL DEFAULT '';

ALTER TABLE companies
  ALTER COLUMN city SET DEFAULT '';

ALTER TABLE companies
  ALTER COLUMN province SET DEFAULT '';

ALTER TABLE companies
  ALTER COLUMN tax_entity SET DEFAULT 'Sede';

-- 3. Lançamentos: rastreio de rejeição / devolução para rascunho + ligação a terceiro
ALTER TABLE journal_entries
  ADD COLUMN IF NOT EXISTS rejected_by UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE journal_entries
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

ALTER TABLE journal_entries
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- 4. Cadastro de Terceiros (Clientes & Fornecedores — MasterFiles SAF-T AO)
CREATE TABLE IF NOT EXISTS counterparties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- CUSTOMER | SUPPLIER | BOTH
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  nif TEXT NOT NULL,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  tax_residency TEXT NOT NULL DEFAULT 'RESIDENT', -- RESIDENT | PERMANENT_ESTABLISHMENT | NON_RESIDENT
  country_code TEXT NOT NULL DEFAULT 'AO',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  province TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  withholding_regime TEXT NOT NULL DEFAULT 'STANDARD', -- STANDARD | EXEMPT | NON_RESIDENT_6_5 | SELF_BILLING
  vat_withholding_regime TEXT NOT NULL DEFAULT 'NONE', -- NONE | CAPTIVE_50 | CAPTIVE_100
  self_billing BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS counterparties_company_code_uidx
  ON counterparties (company_id, code);

CREATE INDEX IF NOT EXISTS counterparties_ws_company_kind_idx
  ON counterparties (workspace_id, company_id, kind);

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS counterparty_id UUID REFERENCES counterparties(id) ON DELETE SET NULL;

ALTER TABLE journal_entries
  ADD COLUMN IF NOT EXISTS counterparty_id UUID REFERENCES counterparties(id) ON DELETE SET NULL;

-- 5. Recuperação de palavra-passe (token de utilização única com expiração)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx
  ON password_reset_tokens (user_id);

-- 6. Política de contas de agregação activa de imediato nas contas oficiais PGC
UPDATE accounts
SET posting_policy_validated = TRUE
WHERE posting_policy = 'AGGREGATION'
  AND posting_policy_validated = FALSE;

-- 7. Integridade de períodos contabilísticos: datas válidas + prevenção de sobreposição no PostgreSQL
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounting_periods_date_order_chk'
  ) THEN
    ALTER TABLE accounting_periods
      ADD CONSTRAINT accounting_periods_date_order_chk
      CHECK (start_date <= end_date);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION somaqui_iso_daterange(p_start TEXT, p_end TEXT)
RETURNS daterange
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT daterange(
    make_date(
      substring(p_start FROM 1 FOR 4)::int,
      substring(p_start FROM 6 FOR 2)::int,
      substring(p_start FROM 9 FOR 2)::int
    ),
    make_date(
      substring(p_end FROM 1 FOR 4)::int,
      substring(p_end FROM 6 FOR 2)::int,
      substring(p_end FROM 9 FOR 2)::int
    ),
    '[]'
  );
$$;

CREATE OR REPLACE FUNCTION prevent_overlapping_accounting_periods()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM accounting_periods p
    WHERE p.company_id = NEW.company_id
      AND p.id <> NEW.id
      AND somaqui_iso_daterange(p.start_date, p.end_date)
          && somaqui_iso_daterange(NEW.start_date, NEW.end_date)
  ) THEN
    RAISE EXCEPTION 'Já existe um período contabilístico com datas sobrepostas para esta empresa (% a %).', NEW.start_date, NEW.end_date
      USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_overlapping_accounting_periods ON accounting_periods;
CREATE TRIGGER trg_prevent_overlapping_accounting_periods
  BEFORE INSERT OR UPDATE OF company_id, start_date, end_date
  ON accounting_periods
  FOR EACH ROW
  EXECUTE FUNCTION prevent_overlapping_accounting_periods();

-- No PostgreSQL gerido (Neon/produção), adiciona também EXCLUDE USING gist via btree_gist
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS btree_gist;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounting_periods_no_overlap_excl'
  ) THEN
    ALTER TABLE accounting_periods
      ADD CONSTRAINT accounting_periods_no_overlap_excl
      EXCLUDE USING gist (
        company_id WITH =,
        somaqui_iso_daterange(start_date, end_date) WITH &&
      );
  END IF;
EXCEPTION
  WHEN undefined_file OR feature_not_supported OR insufficient_privilege OR invalid_object_definition THEN
    RAISE NOTICE 'btree_gist indisponível neste motor; trigger trg_prevent_overlapping_accounting_periods permanece activo.';
  WHEN exclusion_violation THEN
    RAISE NOTICE 'Foram detectados períodos sobrepostos pré-existentes; remova os períodos vazios duplicados. Novos períodos sobrepostos já estão bloqueados pelo trigger.';
END $$;

-- 8. Regra automática bloqueadora de reconciliação bancária pendente nos escritórios já criados
ALTER TABLE close_checklist_templates
  DROP CONSTRAINT IF EXISTS close_checklist_templates_check_kind_check;

ALTER TABLE close_checklist_templates
  ADD CONSTRAINT close_checklist_templates_check_kind_check
  CHECK (
    check_kind IN (
      'AUTO_NO_PENDING_DOCS',
      'AUTO_NO_UNREVIEWED_DUPLICATES',
      'AUTO_NO_DRAFT_ENTRIES',
      'AUTO_NO_OPEN_TASKS',
      'AUTO_TRIAL_BALANCE_RECONCILED',
      'AUTO_NO_UNMATCHED_BANK_LINES',
      'MANUAL_CONFIRMATION'
    )
  );

INSERT INTO close_checklist_templates (
  workspace_id, code, title, description, check_kind, is_blocking, sort_order, is_active
)
SELECT
  w.id,
  'BANK_RECON_UNMATCHED',
  'Movimentos bancários de extractos reconciliados',
  'Sem linhas de extractos bancários em estado «Sem correspondência» ou «Divergência».',
  'AUTO_NO_UNMATCHED_BANK_LINES',
  TRUE,
  55,
  TRUE
FROM workspaces w
WHERE NOT EXISTS (
  SELECT 1 FROM close_checklist_templates t
  WHERE t.workspace_id = w.id AND t.code = 'BANK_RECON_UNMATCHED'
);
