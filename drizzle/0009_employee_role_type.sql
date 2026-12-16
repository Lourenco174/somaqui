-- Classificação PGCA de colaboradores na folha salarial (Empregado vs Órgão Social)
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS role_type TEXT NOT NULL DEFAULT 'EMPLOYEE';
