-- Somaqui Fase 1 — Catálogo PGC Angolano Versionado (Decreto n.º 82/01 + IVA Dec. Pres. n.º 180/19)
-- Migração aditiva e reversível (ver drizzle/rollback/0001_pgc_versioned_catalog.down.sql).

CREATE TABLE IF NOT EXISTS chart_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'AO',
  scope TEXT NOT NULL DEFAULT 'COMMERCIAL_AND_PUBLIC_ENTERPRISES',
  source_diploma TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  source_checksum TEXT NOT NULL DEFAULT '',
  consulted_at TEXT NOT NULL DEFAULT '',
  effective_date TEXT NOT NULL DEFAULT '',
  validation_status TEXT NOT NULL DEFAULT 'PENDING_PROFESSIONAL_REVIEW'
    CHECK (validation_status IN ('PENDING_PROFESSIONAL_REVIEW', 'VALIDATED')),
  is_official BOOLEAN NOT NULL DEFAULT TRUE,
  includes_class_9 BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chart_version_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chart_version_id UUID NOT NULL REFERENCES chart_versions(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  class_code TEXT NOT NULL,
  level INTEGER NOT NULL,
  parent_code TEXT,
  type TEXT NOT NULL CHECK (type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE', 'RESULT', 'MIXED')),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('DEBIT', 'CREDIT', 'MIXED')),
  is_group_candidate BOOLEAN NOT NULL DEFAULT FALSE,
  is_iva_extension BOOLEAN NOT NULL DEFAULT FALSE,
  source_diploma TEXT NOT NULL DEFAULT '',
  source_section TEXT NOT NULL DEFAULT '',
  source_line INTEGER,
  has_source_exception BOOLEAN NOT NULL DEFAULT FALSE,
  source_exception_note TEXT,
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE (chart_version_id, code)
);
CREATE INDEX IF NOT EXISTS chart_version_accounts_version_class_idx
  ON chart_version_accounts(chart_version_id, class_code);

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS sector_regime TEXT NOT NULL DEFAULT 'COMMERCIAL_PGC',
  ADD COLUMN IF NOT EXISTS chart_version_id UUID REFERENCES chart_versions(id) ON DELETE SET NULL;

-- Expandir CHECK constraints em accounts.type e accounts.normal_balance sem fabricar naturezas para contas mistas/resultados
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'accounts'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%type%' OR pg_get_constraintdef(oid) LIKE '%normal_balance%')
  LOOP
    EXECUTE format('ALTER TABLE accounts DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE accounts
  ADD CONSTRAINT accounts_type_check
    CHECK (type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE', 'RESULT', 'MIXED')),
  ADD CONSTRAINT accounts_normal_balance_check
    CHECK (normal_balance IN ('DEBIT', 'CREDIT', 'MIXED'));

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS chart_version_id UUID REFERENCES chart_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS class_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS is_official BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS posting_policy TEXT NOT NULL DEFAULT 'UNVALIDATED'
    CHECK (posting_policy IN ('UNVALIDATED', 'AGGREGATION', 'POSTABLE')),
  ADD COLUMN IF NOT EXISTS posting_policy_validated BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS source_reference TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS accounts_company_class_idx ON accounts(company_id, class_code);

CREATE TABLE IF NOT EXISTS company_chart_migrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  from_version_code TEXT,
  to_version_code TEXT NOT NULL,
  mapping_json JSONB NOT NULL,
  diff_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED', 'ROLLED_BACK')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS company_chart_migrations_company_idx
  ON company_chart_migrations(workspace_id, company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS account_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  conflict_mode TEXT NOT NULL DEFAULT 'skip',
  created_account_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_snapshots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED', 'ROLLED_BACK')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rolled_back_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rolled_back_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS account_import_batches_company_idx
  ON account_import_batches(workspace_id, company_id, created_at DESC);
