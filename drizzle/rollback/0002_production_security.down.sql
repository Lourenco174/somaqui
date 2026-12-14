-- Rollback da migração 0002_production_security.sql

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
DROP FUNCTION IF EXISTS somaqui_prevent_audit_log_mutation();

DROP TABLE IF EXISTS auth_rate_limits;
DROP TABLE IF EXISTS bootstrap_invitations;

ALTER TABLE users
  DROP COLUMN IF EXISTS password_updated_at,
  DROP COLUMN IF EXISTS must_change_password;

DELETE FROM schema_migrations WHERE version = '0002_production_security.sql';
