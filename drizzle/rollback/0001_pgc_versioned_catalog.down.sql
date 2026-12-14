-- Rollback da migração 0001_pgc_versioned_catalog.sql
-- Executar apenas após backup confirmado da base de dados.

DROP TABLE IF EXISTS account_import_batches;
DROP TABLE IF EXISTS company_chart_migrations;

DROP INDEX IF EXISTS accounts_company_class_idx;

ALTER TABLE accounts
  DROP COLUMN IF EXISTS source_reference,
  DROP COLUMN IF EXISTS posting_policy_validated,
  DROP COLUMN IF EXISTS posting_policy,
  DROP COLUMN IF EXISTS is_official,
  DROP COLUMN IF EXISTS level,
  DROP COLUMN IF EXISTS class_code,
  DROP COLUMN IF EXISTS chart_version_id;

ALTER TABLE companies
  DROP COLUMN IF EXISTS chart_version_id,
  DROP COLUMN IF EXISTS sector_regime;

DROP TABLE IF EXISTS chart_version_accounts;
DROP TABLE IF EXISTS chart_versions;

DELETE FROM schema_migrations WHERE version = '0001_pgc_versioned_catalog.sql';
