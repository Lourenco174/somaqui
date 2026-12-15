-- Rollback da Migration 0004
ALTER TABLE chart_versions
  ALTER COLUMN validation_status SET DEFAULT 'PENDING_PROFESSIONAL_REVIEW';

ALTER TABLE accounts
  ALTER COLUMN validation_status SET DEFAULT 'PENDING_VALIDATION';
