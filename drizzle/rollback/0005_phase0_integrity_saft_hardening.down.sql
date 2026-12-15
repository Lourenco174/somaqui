-- Rollback da Migration 0005 (Fase 0)
DELETE FROM close_checklist_templates WHERE code = 'BANK_RECON_UNMATCHED';

ALTER TABLE accounting_periods DROP CONSTRAINT IF EXISTS accounting_periods_no_overlap_excl;
DROP TRIGGER IF EXISTS trg_prevent_overlapping_accounting_periods ON accounting_periods;
DROP FUNCTION IF EXISTS prevent_overlapping_accounting_periods();
DROP FUNCTION IF EXISTS somaqui_iso_daterange(TEXT, TEXT);
ALTER TABLE accounting_periods DROP CONSTRAINT IF EXISTS accounting_periods_date_order_chk;

DROP TABLE IF EXISTS password_reset_tokens;

ALTER TABLE journal_entries DROP COLUMN IF EXISTS counterparty_id;
ALTER TABLE documents DROP COLUMN IF EXISTS counterparty_id;
DROP TABLE IF EXISTS counterparties;

ALTER TABLE journal_entries DROP COLUMN IF EXISTS rejection_reason;
ALTER TABLE journal_entries DROP COLUMN IF EXISTS rejected_at;
ALTER TABLE journal_entries DROP COLUMN IF EXISTS rejected_by;

ALTER TABLE companies DROP COLUMN IF EXISTS municipality;
ALTER TABLE companies DROP COLUMN IF EXISTS commercial_registry;

ALTER TABLE workspaces DROP COLUMN IF EXISTS enforce_segregation_of_duties;
ALTER TABLE workspaces DROP COLUMN IF EXISTS producer_nif;
