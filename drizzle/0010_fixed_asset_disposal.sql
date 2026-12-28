-- Migration 0010: Abate (baixa) de Activos Fixos com lançamento automático PGCA,
-- amortização proporcional no mês do abate, estorno rastreável e configuração de contas por empresa.

-- 1. Configuração de contas PGCA de activos fixos e abates por empresa
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS fixed_asset_account_config JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Campos de abate, auditoria e rastreabilidade contabilística em fixed_assets
ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_reason TEXT;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_reason_detail TEXT;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_net_book_value_minor BIGINT;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_proceeds_account_kind TEXT;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_proceeds_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_depr_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposed_by UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS disposed_at TIMESTAMPTZ;

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 3. Suporte a amortização proporcional de abate e estorno sem apagar histórico em fixed_asset_depreciations
ALTER TABLE fixed_asset_depreciations
  ADD COLUMN IF NOT EXISTS is_disposal_pro_rata BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE fixed_asset_depreciations
  ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE fixed_asset_depreciations
  ADD COLUMN IF NOT EXISTS reversed_by_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL;

DROP INDEX IF EXISTS fixed_asset_depr_asset_period_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS fixed_asset_depr_asset_period_active_uidx
  ON fixed_asset_depreciations (asset_id, period_id)
  WHERE is_reversed = FALSE;

-- 4. Histórico imutável de eventos de abate e estorno de activos fixos
CREATE TABLE IF NOT EXISTS fixed_asset_disposal_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL, -- DISPOSED | REVERSED
  event_date TEXT NOT NULL, -- YYYY-MM-DD
  period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  reason_detail TEXT NOT NULL DEFAULT '',
  acquisition_cost_minor BIGINT NOT NULL,
  accumulated_depr_minor BIGINT NOT NULL,
  pro_rata_depr_minor BIGINT NOT NULL DEFAULT 0,
  net_book_value_minor BIGINT NOT NULL,
  proceeds_minor BIGINT NOT NULL DEFAULT 0,
  gain_loss_minor BIGINT NOT NULL DEFAULT 0,
  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  depr_journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS fixed_asset_disposal_events_ws_co_idx
  ON fixed_asset_disposal_events (workspace_id, company_id, created_at);

CREATE INDEX IF NOT EXISTS fixed_asset_disposal_events_asset_idx
  ON fixed_asset_disposal_events (asset_id, created_at);
