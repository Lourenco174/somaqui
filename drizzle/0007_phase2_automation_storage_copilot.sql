-- Migration 0007: Fase 2 — Arquivo Digital Privado Encriptado, OCR/QR, Duplicados Semânticos,
-- Lançamentos Recorrentes / Acréscimos, Importador SAF-T Faturação e Conciliação Bancária 1-para-N.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS inbox_email_alias TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS document_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  storage_driver TEXT NOT NULL DEFAULT 'ENCRYPTED_VAULT', -- ENCRYPTED_VAULT | VERCEL_BLOB_PRIVATE | S3_PRIVATE
  storage_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  encryption_iv TEXT NOT NULL DEFAULT '',
  encryption_tag TEXT NOT NULL DEFAULT '',
  content_encrypted_base64 TEXT NOT NULL DEFAULT '',
  ingestion_channel TEXT NOT NULL DEFAULT 'WEB_UPLOAD', -- WEB_UPLOAD | EMAIL_INBOX | WHATSAPP | CLIENT_PORTAL
  ocr_status TEXT NOT NULL DEFAULT 'EXTRACTED', -- PENDING | EXTRACTED | NEEDS_REVIEW | FAILED
  ocr_extracted_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ocr_confidence INTEGER NOT NULL DEFAULT 0,
  semantic_duplicate_of_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  semantic_duplicate_reason TEXT NOT NULL DEFAULT '',
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS document_files_ws_co_idx
  ON document_files (workspace_id, company_id, created_at);

CREATE INDEX IF NOT EXISTS document_files_doc_idx
  ON document_files (document_id);

CREATE TABLE IF NOT EXISTS recurring_entry_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  journal_id UUID NOT NULL REFERENCES journals(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'RECORRENTE', -- RECORRENTE | ACRESCIMO | DIFERIMENTO | RENDA | SEGURO | AVENCA
  frequency TEXT NOT NULL DEFAULT 'MONTHLY', -- MONTHLY | QUARTERLY | ANNUAL
  day_of_month INTEGER NOT NULL DEFAULT 1,
  start_date TEXT NOT NULL,
  end_date TEXT,
  total_installments INTEGER,
  executed_count INTEGER NOT NULL DEFAULT 0,
  lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS recurring_templates_ws_co_idx
  ON recurring_entry_templates (workspace_id, company_id);

CREATE TABLE IF NOT EXISTS saft_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL,
  source_software TEXT NOT NULL DEFAULT 'SAF-T (AO)',
  saft_type TEXT NOT NULL DEFAULT 'F', -- F | R | A | I
  filename TEXT NOT NULL,
  total_invoices INTEGER NOT NULL DEFAULT 0,
  imported_entries INTEGER NOT NULL DEFAULT 0,
  skipped_duplicates INTEGER NOT NULL DEFAULT 0,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS saft_import_batches_co_idx
  ON saft_import_batches (workspace_id, company_id, created_at);

-- Suporte a correspondência 1-para-N em extractos bancários (1 transferência paga várias facturas/lançamentos)
ALTER TABLE bank_statement_lines
  ADD COLUMN IF NOT EXISTS bank_profile TEXT NOT NULL DEFAULT 'GENERIC';

ALTER TABLE bank_statement_lines
  ADD COLUMN IF NOT EXISTS matched_entry_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE bank_statement_lines
  ADD COLUMN IF NOT EXISTS auto_classification TEXT NOT NULL DEFAULT '';
