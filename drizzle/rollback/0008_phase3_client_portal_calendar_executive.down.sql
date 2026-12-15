-- Rollback da Migration 0008 (Fase 3)
DROP TABLE IF EXISTS fiscal_obligations;
DROP TABLE IF EXISTS client_portal_links;
ALTER TABLE companies DROP COLUMN IF EXISTS monthly_retainer_minor;
