-- Migration 0004: Marcar catálogo PGC Angolano e contas como VALIDATED por omissão
ALTER TABLE chart_versions
  ALTER COLUMN validation_status SET DEFAULT 'VALIDATED';

ALTER TABLE accounts
  ALTER COLUMN validation_status SET DEFAULT 'VALIDATED';

UPDATE chart_versions
SET validation_status = 'VALIDATED'
WHERE validation_status <> 'VALIDATED';

UPDATE accounts
SET validation_status = 'VALIDATED'
WHERE validation_status <> 'VALIDATED';
