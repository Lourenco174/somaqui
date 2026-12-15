-- Rollback da Migration 0007 (Fase 2)
ALTER TABLE bank_statement_lines DROP COLUMN IF EXISTS auto_classification;
ALTER TABLE bank_statement_lines DROP COLUMN IF EXISTS matched_entry_ids_json;
ALTER TABLE bank_statement_lines DROP COLUMN IF EXISTS bank_profile;
DROP TABLE IF EXISTS saft_import_batches;
DROP TABLE IF EXISTS recurring_entry_templates;
DROP TABLE IF EXISTS document_files;
ALTER TABLE companies DROP COLUMN IF EXISTS inbox_email_alias;
