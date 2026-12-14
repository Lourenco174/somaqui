-- Somaqui Fase 2 — Segurança de Produção, Bootstrap de Proprietário, Convites, Rate Limit e Auditoria Append-Only
-- Migração aditiva e reversível (ver drizzle/rollback/0002_production_security.down.sql).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS bootstrap_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('OWNER_BOOTSTRAP', 'WORKSPACE_INVITE', 'PASSWORD_RESET')),
  token_hash TEXT NOT NULL UNIQUE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
  target_email TEXT NOT NULL,
  target_name TEXT NOT NULL DEFAULT '',
  role TEXT CHECK (role IN ('ADMIN', 'ACCOUNTANT', 'TECHNICIAN')),
  all_companies BOOLEAN NOT NULL DEFAULT TRUE,
  company_ids_json JSONB,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bootstrap_invitations_email_idx
  ON bootstrap_invitations(target_email, kind);
CREATE INDEX IF NOT EXISTS bootstrap_invitations_ws_idx
  ON bootstrap_invitations(workspace_id, kind);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_blocked_idx
  ON auth_rate_limits(blocked_until);

-- Garantir auditoria estritamente append-only (impede UPDATE/DELETE acidental ou malicioso em audit_logs;
-- permite apenas limpeza controlada de escritórios is_demo=true quando a transacção activa explicitamente
-- SET LOCAL somaqui.allow_demo_cleanup = 'on').
CREATE OR REPLACE FUNCTION somaqui_prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('somaqui.allow_demo_cleanup', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs é estritamente append-only: alterações e eliminações são proibidas.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION somaqui_prevent_audit_log_mutation();
