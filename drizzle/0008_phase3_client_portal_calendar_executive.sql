-- Migration 0008: Fase 3 — Portal do Cliente + WhatsApp, Calendário Fiscal Angolano Vivo
-- com SLA e Rentabilidade por Cliente, Relatório Executivo Consultivo e Onboarding 5 Minutos.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS monthly_retainer_minor BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS client_portal_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT 'Portal do Empresário',
  whatsapp_phone TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  last_accessed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS client_portal_links_co_idx
  ON client_portal_links (workspace_id, company_id);

CREATE TABLE IF NOT EXISTS fiscal_obligations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  obligation_code TEXT NOT NULL,
  title TEXT NOT NULL,
  legal_basis TEXT NOT NULL DEFAULT '',
  fiscal_year INTEGER NOT NULL,
  reference_month INTEGER, -- 1..12 ou NULL para anual
  due_date TEXT NOT NULL,  -- YYYY-MM-DD
  extended_due_date TEXT,  -- Prorrogação oficial AGT
  extension_note TEXT NOT NULL DEFAULT '',
  assigned_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | IN_PROGRESS | SUBMITTED | OVERDUE
  sla_hours_budget INTEGER NOT NULL DEFAULT 2,
  time_spent_minutes INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS fiscal_obligations_co_code_yr_mo_uidx
  ON fiscal_obligations (company_id, obligation_code, fiscal_year, COALESCE(reference_month, 0));

CREATE INDEX IF NOT EXISTS fiscal_obligations_ws_due_idx
  ON fiscal_obligations (workspace_id, due_date, status);
