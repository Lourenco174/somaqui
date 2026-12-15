-- ============================================================================
-- Migration 0003: Portal Super-Admin, Licenças (7d / Mensal / Anual),
-- Dados completos de empresas/escritórios, Fase 3 (Automação controlada,
-- Reconciliação bancária, Fecho multiempresa, Migração) e Fase 4 (Telemetria)
-- ============================================================================

-- 1. Utilizador Super-Admin da Plataforma
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Dados completos dos escritórios (workspaces)
ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS nif TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS commercial_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT 'Luanda',
  ADD COLUMN IF NOT EXISTS province TEXT NOT NULL DEFAULT 'Luanda',
  ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';

-- 3. Dados completos das empresas-clientes (também usados no SAF-T AO e Fecho Mensal)
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS commercial_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT 'Luanda',
  ADD COLUMN IF NOT EXISTS province TEXT NOT NULL DEFAULT 'Luanda',
  ADD COLUMN IF NOT EXISTS postal_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS activity_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tax_entity TEXT NOT NULL DEFAULT 'Global',
  ADD COLUMN IF NOT EXISTS software_validation_number TEXT NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS responsible_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS close_deadline_day INTEGER NOT NULL DEFAULT 10;

-- 4. Licenças de Escritórios (7 dias de teste, Mensal, Anual)
CREATE TABLE IF NOT EXISTS workspace_licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
  license_key TEXT NOT NULL UNIQUE,
  plan_type TEXT NOT NULL CHECK (plan_type IN ('TRIAL_7D', 'MONTHLY', 'ANNUAL')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  max_companies INTEGER NOT NULL DEFAULT 25,
  max_users INTEGER NOT NULL DEFAULT 10,
  price_minor BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'AOA',
  owner_email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS workspace_licenses_status_exp_idx
  ON workspace_licenses(status, expires_at);

CREATE TABLE IF NOT EXISTS license_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id UUID NOT NULL REFERENCES workspace_licenses(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  previous_plan TEXT,
  new_plan TEXT,
  previous_expires_at TIMESTAMPTZ,
  new_expires_at TIMESTAMPTZ,
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS license_events_ws_idx ON license_events(workspace_id, created_at DESC);

-- 5. Fase 3A & 3E: Filas de importação em lote (documentos, saldos de abertura, movimentos, empresas)
CREATE TABLE IF NOT EXISTS document_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  import_kind TEXT NOT NULL CHECK (
    import_kind IN ('DOCUMENTS_BATCH', 'OPENING_BALANCES', 'HISTORICAL_ENTRIES', 'COMPANIES_MIGRATION')
  ),
  status TEXT NOT NULL DEFAULT 'PROCESSED' CHECK (
    status IN ('PREVIEW', 'PROCESSED', 'PARTIAL', 'ROLLED_BACK')
  ),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  processed_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  column_mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rolled_back_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS doc_import_batches_ws_idx
  ON document_import_batches(workspace_id, company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS document_import_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES document_import_batches(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL,
  row_hash TEXT NOT NULL,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  normalized_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'IMPORTED', 'ERROR', 'DUPLICATE_REVIEW', 'SKIPPED')
  ),
  error_message TEXT,
  duplicate_reason TEXT,
  created_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  created_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS doc_import_rows_batch_idx ON document_import_rows(batch_id, row_number);
CREATE INDEX IF NOT EXISTS doc_import_rows_hash_idx ON document_import_rows(workspace_id, company_id, row_hash);

-- 6. Fase 3B: Regras contabilísticas reutilizáveis (de lançamentos POSTED) e sugestões explicáveis
CREATE TABLE IF NOT EXISTS accounting_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  counterparty_pattern TEXT NOT NULL,
  doc_type_filter TEXT NOT NULL DEFAULT '',
  journal_id UUID NOT NULL REFERENCES journals(id) ON DELETE RESTRICT,
  debit_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  credit_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  default_description TEXT NOT NULL DEFAULT '',
  source_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  confidence_score INTEGER NOT NULL DEFAULT 80,
  usage_count INTEGER NOT NULL DEFAULT 0,
  approved_count INTEGER NOT NULL DEFAULT 0,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS accounting_rules_ws_co_idx ON accounting_rules(workspace_id, company_id);

CREATE TABLE IF NOT EXISTS entry_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  rule_id UUID REFERENCES accounting_rules(id) ON DELETE SET NULL,
  rule_version INTEGER NOT NULL DEFAULT 1,
  suggested_journal_id UUID NOT NULL REFERENCES journals(id) ON DELETE RESTRICT,
  suggested_description TEXT NOT NULL,
  suggested_lines_json JSONB NOT NULL,
  confidence_score INTEGER NOT NULL DEFAULT 0,
  risk_level TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
  explanation TEXT NOT NULL,
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (
    status IN ('PENDING_REVIEW', 'APPROVED_DRAFT', 'APPROVED_POSTED', 'REJECTED')
  ),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  resulting_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS entry_suggestions_ws_co_idx
  ON entry_suggestions(workspace_id, company_id, status);

-- 7. Fase 3C: Reconciliação Bancária CSV/XLSX
CREATE TABLE IF NOT EXISTS bank_statement_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  bank_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  file_name TEXT NOT NULL,
  statement_currency TEXT NOT NULL DEFAULT 'AOA',
  total_lines INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  likely_count INTEGER NOT NULL DEFAULT 0,
  unmatched_count INTEGER NOT NULL DEFAULT 0,
  discrepancy_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS bank_stmt_imports_ws_co_idx
  ON bank_statement_imports(workspace_id, company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bank_statement_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id UUID NOT NULL REFERENCES bank_statement_imports(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  line_number INTEGER NOT NULL,
  tx_date TEXT NOT NULL,
  description TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  amount_minor BIGINT NOT NULL,
  balance_after_minor BIGINT,
  match_status TEXT NOT NULL DEFAULT 'UNMATCHED' CHECK (
    match_status IN ('MATCHED', 'LIKELY', 'UNMATCHED', 'DISCREPANCY', 'IGNORED', 'DRAFT_CREATED')
  ),
  matched_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  match_confidence INTEGER NOT NULL DEFAULT 0,
  match_explanation TEXT NOT NULL DEFAULT '',
  discrepancy_minor BIGINT NOT NULL DEFAULT 0,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS bank_stmt_lines_import_idx ON bank_statement_lines(import_id, line_number);

-- 8. Fase 3D: Checklist de Fecho Multiempresa e Lembretes ao Cliente
CREATE TABLE IF NOT EXISTS close_checklist_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  check_kind TEXT NOT NULL CHECK (
    check_kind IN (
      'AUTO_NO_PENDING_DOCS',
      'AUTO_NO_UNREVIEWED_DUPLICATES',
      'AUTO_NO_DRAFT_ENTRIES',
      'AUTO_NO_OPEN_TASKS',
      'AUTO_TRIAL_BALANCE_RECONCILED',
      'MANUAL_CONFIRMATION'
    )
  ),
  is_blocking BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 10,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id, code)
);

CREATE TABLE IF NOT EXISTS period_close_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  template_id UUID NOT NULL REFERENCES close_checklist_templates(id) ON DELETE CASCADE,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  completed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  UNIQUE(period_id, template_id)
);

CREATE TABLE IF NOT EXISTS client_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  message_body TEXT NOT NULL,
  pending_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'DRAFT_PREPARED' CHECK (
    status IN ('DRAFT_PREPARED', 'CONFIRMED_SENT', 'CANCELLED')
  ),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS client_reminders_ws_co_idx
  ON client_reminders(workspace_id, company_id, created_at DESC);

-- 9. Fase 4: Telemetria de produtividade para pilotos (sem dados sensíveis nem PII)
CREATE TABLE IF NOT EXISTS productivity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  duration_ms INTEGER,
  item_count INTEGER NOT NULL DEFAULT 1,
  outcome TEXT NOT NULL DEFAULT 'SUCCESS',
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS productivity_events_ws_idx
  ON productivity_events(workspace_id, event_type, created_at DESC);
