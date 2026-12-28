-- Rollback Migration 0010: Abate (baixa) de Activos Fixos

DROP TABLE IF EXISTS fixed_asset_disposal_events;

DROP INDEX IF EXISTS fixed_asset_depr_asset_period_active_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS fixed_asset_depr_asset_period_uidx
  ON fixed_asset_depreciations (asset_id, period_id);

ALTER TABLE fixed_asset_depreciations
  DROP COLUMN IF EXISTS reversed_by_entry_id,
  DROP COLUMN IF EXISTS is_reversed,
  DROP COLUMN IF EXISTS is_disposal_pro_rata;

ALTER TABLE fixed_assets
  DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS disposed_at,
  DROP COLUMN IF EXISTS disposed_by,
  DROP COLUMN IF EXISTS disposal_period_id,
  DROP COLUMN IF EXISTS disposal_depr_entry_id,
  DROP COLUMN IF EXISTS disposal_journal_entry_id,
  DROP COLUMN IF EXISTS disposal_proceeds_account_id,
  DROP COLUMN IF EXISTS disposal_proceeds_account_kind,
  DROP COLUMN IF EXISTS disposal_net_book_value_minor,
  DROP COLUMN IF EXISTS disposal_reason_detail,
  DROP COLUMN IF EXISTS disposal_reason;

ALTER TABLE companies
  DROP COLUMN IF EXISTS fixed_asset_account_config;
