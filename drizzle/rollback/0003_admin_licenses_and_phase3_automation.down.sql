-- Rollback reversível da Migration 0003 (executar apenas após backup pg_dump)
DROP TABLE IF EXISTS productivity_events;
DROP TABLE IF EXISTS client_reminders;
DROP TABLE IF EXISTS period_close_checks;
DROP TABLE IF EXISTS close_checklist_templates;
DROP TABLE IF EXISTS bank_statement_lines;
DROP TABLE IF EXISTS bank_statement_imports;
DROP TABLE IF EXISTS entry_suggestions;
DROP TABLE IF EXISTS accounting_rules;
DROP TABLE IF EXISTS document_import_rows;
DROP TABLE IF EXISTS document_import_batches;
DROP TABLE IF EXISTS license_events;
DROP TABLE IF EXISTS workspace_licenses;

ALTER TABLE companies
  DROP COLUMN IF EXISTS close_deadline_day,
  DROP COLUMN IF EXISTS responsible_user_id,
  DROP COLUMN IF EXISTS software_validation_number,
  DROP COLUMN IF EXISTS tax_entity,
  DROP COLUMN IF EXISTS activity_description,
  DROP COLUMN IF EXISTS contact_email,
  DROP COLUMN IF EXISTS phone,
  DROP COLUMN IF EXISTS postal_code,
  DROP COLUMN IF EXISTS province,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS address,
  DROP COLUMN IF EXISTS commercial_name;

ALTER TABLE workspaces
  DROP COLUMN IF EXISTS notes,
  DROP COLUMN IF EXISTS contact_email,
  DROP COLUMN IF EXISTS phone,
  DROP COLUMN IF EXISTS province,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS address,
  DROP COLUMN IF EXISTS commercial_name,
  DROP COLUMN IF EXISTS nif;

ALTER TABLE users
  DROP COLUMN IF EXISTS is_platform_admin;
