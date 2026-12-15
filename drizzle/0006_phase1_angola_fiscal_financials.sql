-- Migration 0006: Fase 1 — Conformidade Fiscal e Demonstrações Financeiras Angola (2026–2027)
-- Tabelas fiscais versionadas por data de vigência, cadastro fiscal completo, multi-moeda BNA,
-- Notas às Contas PGCA, Retenções/IVA/DP AGT, Folha Salarial IRT 2026 + INSS,
-- Imposto Industrial Modelo 1, Activos Fixos (Dec. Pres. 207/15), Faturação Eletrónica e Inventários.

-- 1. Cadastro fiscal completo da empresa
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS cae_principal TEXT NOT NULL DEFAULT '';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS regime_iva TEXT NOT NULL DEFAULT 'GERAL';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS regime_imposto_industrial TEXT NOT NULL DEFAULT 'GERAL';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS aipex_zone TEXT NOT NULL DEFAULT 'NONE';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS grande_contribuinte BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS fornecedor_estado BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS entidade_cativadora_iva BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS iva_cativo_rate_bps INTEGER NOT NULL DEFAULT 0;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS fiscal_year_start_month INTEGER NOT NULL DEFAULT 1;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS accountant_name TEXT NOT NULL DEFAULT '';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS ocpca_number TEXT NOT NULL DEFAULT '';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS nif_status TEXT NOT NULL DEFAULT 'UNVERIFIED';

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS nif_verified_at TIMESTAMPTZ;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS nif_verification_source TEXT NOT NULL DEFAULT '';

-- 2. Regras fiscais versionadas por data de vigência (zero hardcode)
CREATE TABLE IF NOT EXISTS tax_rule_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  domain TEXT NOT NULL, -- IRT | INSS | IVA | WITHHOLDINGS | INDUSTRIAL_TAX | FIXED_ASSETS
  version_label TEXT NOT NULL,
  legal_reference TEXT NOT NULL,
  effective_from TEXT NOT NULL, -- YYYY-MM-DD
  effective_to TEXT,            -- NULL = em vigor
  rules_json JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS tax_rule_sets_domain_eff_idx
  ON tax_rule_sets (domain, effective_from);

-- Seed oficial Angola 2026 (idempotente)
INSERT INTO tax_rule_sets (code, domain, version_label, legal_reference, effective_from, effective_to, rules_json)
VALUES
(
  'IRT_OGE_2026',
  'IRT',
  'Tabela IRT Grupo A — OGE 2026 (Lei n.º 14/25)',
  'Lei n.º 14/25 (OGE 2026) — Código do IRT',
  '2026-01-01',
  NULL,
  '{
    "exemptionThresholdMinor": 15000000,
    "foodAllowanceExemptCapMinor": 3000000,
    "transportAllowanceExemptCapMinor": 3000000,
    "familyAllowanceExemptMaxBps": 500,
    "seniorAgeExempt": 60,
    "disabilityMinPercentExempt": 50,
    "brackets": [
      { "index": 1, "minMinor": 0, "maxMinor": 15000000, "fixedMinor": 0, "rateBps": 0, "excessOverMinor": 0 },
      { "index": 2, "minMinor": 15000001, "maxMinor": 20000000, "fixedMinor": 1250000, "rateBps": 1600, "excessOverMinor": 15000000 },
      { "index": 3, "minMinor": 20000001, "maxMinor": 30000000, "fixedMinor": 3125000, "rateBps": 1800, "excessOverMinor": 20000000 },
      { "index": 4, "minMinor": 30000001, "maxMinor": 50000000, "fixedMinor": 4925000, "rateBps": 1900, "excessOverMinor": 30000000 },
      { "index": 5, "minMinor": 50000001, "maxMinor": 100000000, "fixedMinor": 8725000, "rateBps": 2000, "excessOverMinor": 50000000 },
      { "index": 6, "minMinor": 100000001, "maxMinor": 150000000, "fixedMinor": 18725000, "rateBps": 2100, "excessOverMinor": 100000000 },
      { "index": 7, "minMinor": 150000001, "maxMinor": 200000000, "fixedMinor": 29225000, "rateBps": 2200, "excessOverMinor": 150000000 },
      { "index": 8, "minMinor": 200000001, "maxMinor": 250000000, "fixedMinor": 40225000, "rateBps": 2300, "excessOverMinor": 200000000 },
      { "index": 9, "minMinor": 250000001, "maxMinor": 500000000, "fixedMinor": 51725000, "rateBps": 2400, "excessOverMinor": 250000000 },
      { "index": 10, "minMinor": 500000001, "maxMinor": 1000000000, "fixedMinor": 111725000, "rateBps": 2450, "excessOverMinor": 500000000 },
      { "index": 11, "minMinor": 1000000001, "maxMinor": null, "fixedMinor": 234225000, "rateBps": 2500, "excessOverMinor": 1000000000 }
    ]
  }'::jsonb
),
(
  'INSS_DP_227_18',
  'INSS',
  'Segurança Social Obrigatória — DP n.º 227/18 (3% / 8%)',
  'Decreto Presidencial n.º 227/18',
  '2018-09-27',
  NULL,
  '{
    "employeeRateBps": 300,
    "employerRateBps": 800,
    "includeFoodAllowance": true,
    "includeTransportAllowance": true,
    "includeFamilyAllowance": false,
    "includeVacationChristmas": true
  }'::jsonb
),
(
  'IVA_CIVA_2026',
  'IVA',
  'Código do IVA — Taxas e Limiares 2026 (Lei n.º 14/25)',
  'Lei n.º 7/19 (CIVA), Lei n.º 14/25 (OGE 2026) e Regime Especial de Cabinda',
  '2026-01-01',
  NULL,
  '{
    "standardRateBps": 1400,
    "reducedHotelariaRateBps": 700,
    "foodAgriIndustryRateBps": 500,
    "cabindaSpecialRateBps": 100,
    "cabindaAnnexIIIRateBps": 1400,
    "exclusionThresholdMinor": 2500000000,
    "exclusionMaxDocsPerYear": 300,
    "simplifiedMaxThresholdMinor": 35000000000,
    "simplifiedOutputRateBps": 700,
    "simplifiedDeductibleCapBps": 1000,
    "proRataFullDeductionThresholdBps": 9800,
    "thresholdAlertWarnPct": 80,
    "thresholdAlertCriticalPct": 100
  }'::jsonb
),
(
  'WITHHOLDINGS_2026',
  'WITHHOLDINGS',
  'Retenções na Fonte, Auto-Faturação, IP, IAC e Imposto de Selo (2026)',
  'Código do Imposto Industrial (arts. 67.º e 73.º), CIVA, IP, IAC (OGE 2026) e CIS',
  '2026-01-01',
  NULL,
  '{
    "iiServiceRateBps": 650,
    "iiResidentMinimumMinor": 2000000,
    "iiNonResidentMinimumMinor": 0,
    "iiExemptCategories": ["EDUCACAO", "SAUDE", "HOTELARIA", "TELECOMUNICACOES", "TRANSPORTE_PASSAGEIROS", "BANCARIOS_SEGUROS"],
    "selfBillingGoodsRateBps": 200,
    "selfBillingServicesRateBps": 650,
    "selfBillingPaymentDays": 5,
    "selfBillingGeneralCostCapBps": 2000,
    "selfBillingAgriCostCapBps": 4000,
    "ipRentEffectiveRateBps": 1500,
    "iacSectionARateBps": 1500,
    "iacSectionBRateBps": 1000,
    "stampDutyReceiptRateBps": 100,
    "stampDutyBankCommissionRateBps": 100
  }'::jsonb
),
(
  'INDUSTRIAL_TAX_2026',
  'INDUSTRIAL_TAX',
  'Imposto Industrial — Taxas, Tributações Autónomas e Benefícios AIPEX (2026)',
  'Lei n.º 19/14, Lei n.º 26/20 e Lei n.º 14/25',
  '2026-01-01',
  NULL,
  '{
    "ratesBps": {
      "GERAL": 2500,
      "SIMPLIFICADO": 2500,
      "AGRICOLA_PESCAS": 1000,
      "BANCA_SEGUROS_TELECOM_PETROLEO": 3500
    },
    "aipexZoneReductionBps": {
      "NONE": 0,
      "ZONA_A": 2000,
      "ZONA_B": 4000,
      "ZONA_C": 8000
    },
    "provisionalPaymentRateBps": 200,
    "lossCarryforwardYears": 5,
    "autonomousImproperlyDocBps": 200,
    "autonomousUndocumentedBps": 400,
    "autonomousNonMecenatoDonationsBps": 1500,
    "autonomousConfidentialStandardBps": 3000,
    "autonomousConfidentialElevatedBps": 5000
  }'::jsonb
),
(
  'FIXED_ASSETS_DP_207_15',
  'FIXED_ASSETS',
  'Tabela Oficial de Reintegrações e Amortizações — DP n.º 207/15',
  'Decreto Presidencial n.º 207/15 de 5 de Novembro',
  '2015-11-05',
  NULL,
  '{
    "defaultSection": "G",
    "categories": [
      { "code": "G-01", "caePrefix": "*", "label": "Edifícios comerciais e administrativos", "maxRateBps": 200, "usefulLifeYears": 50 },
      { "code": "G-02", "caePrefix": "10,11,13,20,25,41", "label": "Edifícios industriais e armazéns", "maxRateBps": 400, "usefulLifeYears": 25 },
      { "code": "G-03", "caePrefix": "*", "label": "Instalações eléctricas, água e climatização", "maxRateBps": 1000, "usefulLifeYears": 10 },
      { "code": "G-04", "caePrefix": "10,20,25,41,42,43", "label": "Máquinas e equipamentos industriais gerais", "maxRateBps": 1250, "usefulLifeYears": 8 },
      { "code": "G-05", "caePrefix": "*", "label": "Ferramentas e utensílios", "maxRateBps": 2500, "usefulLifeYears": 4 },
      { "code": "G-06", "caePrefix": "*", "label": "Equipamento informático e computadores", "maxRateBps": 3333, "usefulLifeYears": 3 },
      { "code": "G-07", "caePrefix": "*", "label": "Software e licenças informáticas (intangíveis)", "maxRateBps": 3333, "usefulLifeYears": 3 },
      { "code": "G-08", "caePrefix": "*", "label": "Mobiliário e equipamento de escritório", "maxRateBps": 1000, "usefulLifeYears": 10 },
      { "code": "G-09", "caePrefix": "*", "label": "Viaturas ligeiras de passageiros/mistas", "maxRateBps": 2500, "usefulLifeYears": 4 },
      { "code": "G-10", "caePrefix": "49,41,42,01", "label": "Viaturas pesadas de mercadorias e máquinas de obra", "maxRateBps": 2000, "usefulLifeYears": 5 },
      { "code": "G-11", "caePrefix": "*", "label": "Geradores e equipamentos de energia", "maxRateBps": 1666, "usefulLifeYears": 6 },
      { "code": "G-12", "caePrefix": "*", "label": "Despesas de constituição e trespasses (intangíveis)", "maxRateBps": 2000, "usefulLifeYears": 5 }
    ]
  }'::jsonb
)
ON CONFLICT (code) DO NOTHING;

-- 3. Taxas de câmbio BNA (multi-moeda AOA / USD / EUR)
CREATE TABLE IF NOT EXISTS exchange_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  rate_date TEXT NOT NULL, -- YYYY-MM-DD
  currency_code TEXT NOT NULL, -- USD | EUR | ZAR | GBP
  rate_to_aoa_micro BIGINT NOT NULL, -- 1 unidade moeda estrangeira em micro-Kz (ex: 912.50 Kz = 912500000)
  source TEXT NOT NULL DEFAULT 'BNA',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS exchange_rates_ws_date_ccy_uidx
  ON exchange_rates (workspace_id, rate_date, currency_code);

-- 4. Notas às Contas PGCA (Notas 1 a 18, editáveis com histórico de versão)
CREATE TABLE IF NOT EXISTS financial_statement_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  note_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  auto_content TEXT NOT NULL DEFAULT '',
  edited_content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS fs_notes_period_num_uidx
  ON financial_statement_notes (period_id, note_number);

-- 5. Retenções na Fonte, Auto-Faturação, IP, IAC e Imposto de Selo
CREATE TABLE IF NOT EXISTS tax_withholding_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  counterparty_id UUID REFERENCES counterparties(id) ON DELETE SET NULL,
  document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  tax_type TEXT NOT NULL, -- II_6_5 | AUTO_FATURACAO | IP_RENDA | IAC | IMPOSTO_SELO
  direction TEXT NOT NULL DEFAULT 'PURCHASE', -- PURCHASE | SALE
  regime TEXT NOT NULL DEFAULT 'RESIDENT', -- RESIDENT | NON_RESIDENT | GOODS | SERVICES | SECTION_A | SECTION_B
  counterparty_name TEXT NOT NULL DEFAULT '',
  counterparty_nif TEXT NOT NULL DEFAULT '',
  document_number TEXT NOT NULL DEFAULT '',
  document_date TEXT NOT NULL,
  gross_minor BIGINT NOT NULL,
  vat_rate_bps INTEGER NOT NULL DEFAULT 0,
  vat_minor BIGINT NOT NULL DEFAULT 0,
  vat_captive_rate_bps INTEGER NOT NULL DEFAULT 0,
  vat_captive_minor BIGINT NOT NULL DEFAULT 0,
  withholding_rate_bps INTEGER NOT NULL DEFAULT 0,
  withholding_minor BIGINT NOT NULL DEFAULT 0,
  net_payable_minor BIGINT NOT NULL,
  exemption_reason TEXT NOT NULL DEFAULT '',
  cdt_country_code TEXT NOT NULL DEFAULT '',
  self_billing_deadline TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | SUBMITTED | PAID
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS tax_withholding_ws_co_period_idx
  ON tax_withholding_items (workspace_id, company_id, period_id);

-- 6. Reconciliação DP IVA contra ficheiro pré-preenchido da AGT
CREATE TABLE IF NOT EXISTS vat_agt_prefill_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  source_filename TEXT NOT NULL,
  total_agt_lines INTEGER NOT NULL DEFAULT 0,
  matched_lines INTEGER NOT NULL DEFAULT 0,
  divergent_lines INTEGER NOT NULL DEFAULT 0,
  report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vat_agt_prefill_period_idx
  ON vat_agt_prefill_imports (company_id, period_id, created_at);

-- 7. Folha Salarial Integrada (Colaboradores + Processamentos IRT 2026 / INSS)
CREATE TABLE IF NOT EXISTS employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  nif TEXT NOT NULL DEFAULT '',
  inss_number TEXT NOT NULL DEFAULT '',
  role_title TEXT NOT NULL DEFAULT '',
  admission_date TEXT NOT NULL DEFAULT '',
  birth_date TEXT NOT NULL DEFAULT '',
  base_salary_minor BIGINT NOT NULL DEFAULT 0,
  food_allowance_minor BIGINT NOT NULL DEFAULT 0,
  transport_allowance_minor BIGINT NOT NULL DEFAULT 0,
  family_allowance_minor BIGINT NOT NULL DEFAULT 0,
  other_taxable_minor BIGINT NOT NULL DEFAULT 0,
  irt_exempt_reason TEXT NOT NULL DEFAULT 'NONE', -- NONE | OVER_60 | VETERAN | DISABILITY_50
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS employees_company_code_uidx
  ON employees (company_id, code);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  rule_version TEXT NOT NULL DEFAULT 'IRT_OGE_2026+INSS_DP_227_18',
  status TEXT NOT NULL DEFAULT 'DRAFT', -- DRAFT | APPROVED | POSTED
  employee_count INTEGER NOT NULL DEFAULT 0,
  total_gross_minor BIGINT NOT NULL DEFAULT 0,
  total_inss_employee_minor BIGINT NOT NULL DEFAULT 0,
  total_inss_employer_minor BIGINT NOT NULL DEFAULT 0,
  total_irt_minor BIGINT NOT NULL DEFAULT 0,
  total_net_minor BIGINT NOT NULL DEFAULT 0,
  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS payroll_runs_co_period_idx
  ON payroll_runs (workspace_id, company_id, period_id);

CREATE TABLE IF NOT EXISTS payroll_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  employee_nif TEXT NOT NULL DEFAULT '',
  base_salary_minor BIGINT NOT NULL DEFAULT 0,
  food_allowance_minor BIGINT NOT NULL DEFAULT 0,
  transport_allowance_minor BIGINT NOT NULL DEFAULT 0,
  family_allowance_minor BIGINT NOT NULL DEFAULT 0,
  other_taxable_minor BIGINT NOT NULL DEFAULT 0,
  vacation_christmas_minor BIGINT NOT NULL DEFAULT 0,
  gross_minor BIGINT NOT NULL DEFAULT 0,
  inss_base_minor BIGINT NOT NULL DEFAULT 0,
  inss_employee_minor BIGINT NOT NULL DEFAULT 0,
  inss_employer_minor BIGINT NOT NULL DEFAULT 0,
  irt_taxable_minor BIGINT NOT NULL DEFAULT 0,
  irt_bracket_index INTEGER NOT NULL DEFAULT 1,
  irt_minor BIGINT NOT NULL DEFAULT 0,
  net_salary_minor BIGINT NOT NULL DEFAULT 0,
  breakdown_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS payroll_items_run_idx
  ON payroll_items (run_id);

-- 8. Imposto Industrial (Modelo 1 / Simplificado) e Reporte de Prejuízos Fiscais (5 anos)
CREATE TABLE IF NOT EXISTS industrial_tax_filings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  fiscal_year INTEGER NOT NULL,
  regime TEXT NOT NULL DEFAULT 'GERAL',
  accounting_result_minor BIGINT NOT NULL DEFAULT 0,
  additions_minor BIGINT NOT NULL DEFAULT 0,
  deductions_minor BIGINT NOT NULL DEFAULT 0,
  prior_losses_applied_minor BIGINT NOT NULL DEFAULT 0,
  taxable_profit_minor BIGINT NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 2500,
  collected_tax_minor BIGINT NOT NULL DEFAULT 0,
  autonomous_tax_minor BIGINT NOT NULL DEFAULT 0,
  provisional_paid_minor BIGINT NOT NULL DEFAULT 0,
  withholdings_credit_minor BIGINT NOT NULL DEFAULT 0,
  payable_or_refundable_minor BIGINT NOT NULL DEFAULT 0,
  adjustments_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS industrial_tax_company_year_uidx
  ON industrial_tax_filings (company_id, fiscal_year);

CREATE TABLE IF NOT EXISTS tax_loss_carryforwards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  origin_year INTEGER NOT NULL,
  expires_year INTEGER NOT NULL,
  original_loss_minor BIGINT NOT NULL,
  utilized_minor BIGINT NOT NULL DEFAULT 0,
  remaining_minor BIGINT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS tax_loss_co_origin_uidx
  ON tax_loss_carryforwards (company_id, origin_year);

-- 9. Activos Fixos / Imobilizado (Decreto Presidencial n.º 207/15)
CREATE TABLE IF NOT EXISTS fixed_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  asset_code TEXT NOT NULL,
  description TEXT NOT NULL,
  cae_code TEXT NOT NULL DEFAULT '',
  category_code TEXT NOT NULL DEFAULT 'G-08',
  asset_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  accum_depr_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  depr_expense_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  acquisition_date TEXT NOT NULL,
  start_use_date TEXT NOT NULL,
  acquisition_cost_minor BIGINT NOT NULL,
  residual_value_minor BIGINT NOT NULL DEFAULT 0,
  accounting_rate_bps INTEGER NOT NULL,
  fiscal_max_rate_bps INTEGER NOT NULL,
  accumulated_depr_minor BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | FULLY_DEPRECIATED | DISPOSED
  disposal_date TEXT,
  disposal_proceeds_minor BIGINT,
  gain_loss_minor BIGINT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS fixed_assets_co_code_uidx
  ON fixed_assets (company_id, asset_code);

CREATE TABLE IF NOT EXISTS fixed_asset_depreciations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES accounting_periods(id) ON DELETE CASCADE,
  amount_minor BIGINT NOT NULL,
  fiscal_allowed_minor BIGINT NOT NULL,
  excess_non_deductible_minor BIGINT NOT NULL DEFAULT 0,
  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS fixed_asset_depr_asset_period_uidx
  ON fixed_asset_depreciations (asset_id, period_id);

-- 10. Prontidão Faturação Eletrónica (Dec. Exec. 683/25 / DP 71/25) & SAF-T Inventários
CREATE TABLE IF NOT EXISTS einvoice_series (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  series_code TEXT NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'FT', -- FT | FR | NC | ND | VD
  agt_series_ref TEXT NOT NULL DEFAULT '',
  last_sequence INTEGER NOT NULL DEFAULT 0,
  last_communicated_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'READY', -- READY | ACTIVE | EXPIRED_60D | CLOSED
  environment TEXT NOT NULL DEFAULT 'HOMOLOGACAO', -- HOMOLOGACAO | PRODUCAO
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS einvoice_series_co_code_uidx
  ON einvoice_series (company_id, series_code, doc_type);

CREATE TABLE IF NOT EXISTS einvoice_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  period_id UUID REFERENCES accounting_periods(id) ON DELETE SET NULL,
  batch_ref TEXT NOT NULL,
  invoice_count INTEGER NOT NULL DEFAULT 0,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  jws_header_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  jws_signature_status TEXT NOT NULL DEFAULT 'UNSIGNED_AWAITING_CERT',
  submission_status TEXT NOT NULL DEFAULT 'PREPARED',
  agt_response_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  fiscal_year INTEGER NOT NULL,
  product_code TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'M', -- M (Mercadorias) | P (Matérias-primas) | A (Produtos acabados) | S (Subprodutos) | T (Produtos em curso)
  unit_of_measure TEXT NOT NULL DEFAULT 'UN',
  quantity_milli BIGINT NOT NULL DEFAULT 0, -- quantidade × 1000
  unit_cost_minor BIGINT NOT NULL DEFAULT 0,
  total_value_minor BIGINT NOT NULL DEFAULT 0,
  account_code TEXT NOT NULL DEFAULT '26.1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_co_year_code_uidx
  ON inventory_items (company_id, fiscal_year, product_code);
