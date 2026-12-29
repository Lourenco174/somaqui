/**
 * Tradução integral de acções e entidades do histórico de alterações para português natural.
 * Nunca expõe códigos técnicos internos (ex.: ENTRY_CREATED, SAFT_AO_VALIDATED, journal_entry).
 */

const ACTION_LABELS: Record<string, string> = {
  ACCOUNT_CREATED: "Conta criada",
  ACCOUNT_UPDATED: "Conta actualizada",
  ACCOUNTANT_AUTOPILOT_EXECUTED: "Rotina automática mensal executada",
  ACCOUNTING_RULE_CREATED: "Regra de contabilização criada",
  ADMIN_CLIENT_PROVISIONED: "Escritório cliente criado",
  ADMIN_CLIENT_WORKSPACE_DELETED: "Escritório cliente removido",
  ADMIN_COMPANY_UPDATED: "Empresa actualizada pela administração",
  ADMIN_USER_INVITED: "Utilizador convidado",
  ADMIN_USER_PASSWORD_RESET_DIRECT: "Palavra-passe reposta",
  ADMIN_USER_PASSWORD_RESET_LINK: "Link de recuperação emitido",
  ADMIN_USER_UPDATED: "Utilizador actualizado",
  ANNUAL_CLOSE_COMPLETED: "Fecho anual concluído",
  ANNUAL_YEAR_OPENED: "Novo exercício aberto",
  BANK_STATEMENT_IMPORTED: "Extracto bancário importado",
  CHART_IMPORT_APPLIED: "Plano de contas importado",
  CHART_IMPORT_ROLLED_BACK: "Importação de plano revertida",
  CHART_VERSION_MIGRATED: "Plano de contas migrado",
  CLIENT_PORTAL_LINK_CREATED: "Ligação do portal do cliente criada",
  CLIENT_REMINDER_CONFIRMED: "Lembrete ao cliente confirmado",
  COMPANY_ARCHIVED: "Empresa arquivada",
  COMPANY_CREATED: "Empresa criada",
  COMPANY_UPDATED: "Empresa actualizada",
  CONFIRM_MATCH: "Reconciliação confirmada",
  COUNTERPARTY_CREATED: "Cliente ou fornecedor criado",
  COUNTERPARTY_UPDATED: "Cliente ou fornecedor actualizado",
  CREATED: "Registo criado",
  DOCUMENT_BATCH_IMPORTED: "Documentos importados em lote",
  DOCUMENT_CREATED: "Documento registado",
  DOCUMENT_FILE_ARCHIVED_PRIVATE: "Ficheiro arquivado no cofre",
  ENTRY_CREATED: "Lançamento criado",
  ENTRY_DRAFT_DELETED: "Rascunho de lançamento eliminado",
  ENTRY_POSTED: "Lançamento publicado",
  ENTRY_REJECTED_TO_DRAFT: "Lançamento devolvido a rascunho",
  ENTRY_REVERSED: "Lançamento estornado",
  ENTRY_SUBMITTED: "Lançamento submetido para revisão",
  ENTRY_UPDATED: "Lançamento alterado",
  ERROR: "Erro registado",
  EXCHANGE_RATE_RECORDED: "Taxa de câmbio registada",
  FINANCIAL_NOTE_UPDATED: "Nota às contas actualizada",
  FINANCIAL_NOTES_RESET_AUTO: "Notas às contas repostas",
  FIXED_ASSET_ACCOUNT_CONFIG_UPDATED: "Contas de activos fixos configuradas",
  FIXED_ASSET_CREATED: "Activo fixo registado",
  FIXED_ASSET_DISPOSAL_REVERSED: "Abate de activo revertido",
  FIXED_ASSET_DISPOSED: "Abate de activo fixo",
  FIXED_ASSET_UPDATED: "Activo fixo actualizado",
  JOURNAL_CREATED: "Diário criado",
  OCR_AUTO_ENTRY_CREATED: "Lançamento automático criado a partir de documento",
  OWNER_BOOTSTRAP_COMPLETED: "Conta do proprietário activada",
  PASSWORD_CHANGED: "Palavra-passe alterada",
  PASSWORD_RESET_COMPLETED: "Palavra-passe recuperada",
  PASSWORD_RESET_REQUESTED: "Pedido de recuperação de palavra-passe",
  PAYROLL_RUN_PROCESSED: "Folha salarial processada",
  PERIOD_CLOSED: "Período fechado",
  PERIOD_CREATED: "Período criado",
  PERIOD_DELETED: "Período eliminado",
  PERIOD_REOPENED: "Período reaberto",
  PLATFORM_ADMIN_ACCOUNT_UPDATED: "Conta de administração actualizada",
  PLATFORM_ADMIN_CREDENTIALS_RESET: "Credenciais de administração repostas",
  SAFT_AO_EXPORTED: "SAF-T exportado",
  SAFT_AO_VALIDATED: "SAF-T validado",
  SAFT_BILLING_IMPORTED: "Faturação importada",
  SKIP: "Registo ignorado",
  SUGGESTION_APPROVED: "Sugestão aprovada",
  TASK_CREATED: "Tarefa criada",
  TASK_UPDATED: "Tarefa actualizada",
  TEMPLATE_CREATED: "Modelo de lançamento criado",
  UPDATE: "Registo actualizado",
  USER_ADDED: "Utilizador adicionado",
  USER_PERMISSIONS_UPDATED: "Permissões actualizadas",
  WORKSPACE_CREATED: "Escritório criado",
  WORKSPACE_INVITE_ACCEPTED: "Convite aceite",
  WORKSPACE_INVITE_CREATED: "Convite criado",
  WORKSPACE_SETTINGS_UPDATED: "Definições do escritório actualizadas",
};

const ENTITY_LABELS: Record<string, string> = {
  account: "Conta",
  account_import_batch: "Importação de plano",
  accounting_period: "Período",
  accounting_rule: "Regra de contabilização",
  bank_statement_import: "Extracto bancário",
  bootstrap_invitation: "Convite inicial",
  client_portal_link: "Portal do cliente",
  client_reminder: "Lembrete",
  company: "Empresa",
  counterparty: "Cliente / Fornecedor",
  document: "Documento",
  document_file: "Ficheiro",
  document_import_batch: "Lote de documentos",
  entry_suggestion: "Sugestão",
  entry_template: "Modelo de lançamento",
  exchange_rate: "Taxa de câmbio",
  financial_statement_note: "Nota às contas",
  fiscal_year: "Exercício fiscal",
  fixed_asset: "Activo fixo",
  journal: "Diário",
  journal_entry: "Lançamento",
  payroll_run: "Folha salarial",
  period: "Período",
  saft_import_batch: "Importação SAF-T",
  task: "Tarefa",
  user: "Utilizador",
  workspace: "Escritório",
  workspace_license: "Licença",
  workspace_member: "Colaborador",
};

export function formatAuditActionLabel(action: string | null | undefined): string {
  const key = (action ?? "").trim().toUpperCase();
  if (!key) return "Alteração registada";
  return ACTION_LABELS[key] ?? "Alteração registada";
}

export function formatAuditEntityLabel(entityType: string | null | undefined): string {
  const key = (entityType ?? "").trim().toLowerCase();
  if (!key) return "Registo";
  return ENTITY_LABELS[key] ?? "Registo";
}

const BRACKETED_CODE_PATTERN = /\[([A-Z][A-Z0-9_ -]{1,})\]/g;
const FIRST_BRACKETED_CODE_PATTERN = /\[([A-Z][A-Z0-9_ -]{1,})\]/;

const ENTRY_STATUS_LABELS_PT: Record<string, string> = {
  DRAFT: "Rascunho",
  SUBMITTED: "Para revisão",
  POSTED: "Publicado",
  REVERSED: "Estornado",
};

const ACCOUNT_TYPE_LABELS_PT: Record<string, string> = {
  ASSET: "Activo",
  LIABILITY: "Passivo",
  EQUITY: "Capital Próprio",
  REVENUE: "Proveito",
  EXPENSE: "Custo",
  RESULT: "Resultado",
  MIXED: "Mista",
};

export function extractEntryTechnicalType(description: string | null | undefined): string | null {
  const raw = description ?? "";
  const match = raw.match(FIRST_BRACKETED_CODE_PATTERN);
  return match ? match[1].trim().replace(/\s+/g, "_") : null;
}

export function sanitizeEntryDescriptionForDisplay(description: string | null | undefined): string {
  let out = (description ?? "").trim();
  if (!out) return "";
  out = out.replace(BRACKETED_CODE_PATTERN, "");
  out = out
    .replace(/\bABATE_ACTIVO\b/g, "Abate de activo fixo")
    .replace(/\bAMORTIZACAO_ABATE\b/g, "Amortização até abate")
    .replace(/\bENTRY_CREATED\b/g, "Lançamento criado")
    .replace(/\bSAFT_AO_VALIDATED\b/g, "SAF-T validado")
    .replace(/\bSAFT_AO_EXPORTED\b/g, "SAF-T exportado");
  out = out.replace(/\s{2,}/g, " ").replace(/^\s*[-—–:]\s*/, "").trim();
  return out;
}

export function formatEntryStatusPt(status: string | null | undefined): string {
  const key = (status ?? "").trim().toUpperCase();
  return ENTRY_STATUS_LABELS_PT[key] ?? (status ?? "—");
}

export function formatAccountTypePt(type: string | null | undefined): string {
  const key = (type ?? "").trim().toUpperCase();
  return ACCOUNT_TYPE_LABELS_PT[key] ?? (type ?? "—");
}

const TECHNICAL_SUMMARY_REPLACEMENTS: Array<[RegExp, string]> = [
  [/urn:OECD:StandardAuditFile-Tax:AO_[0-9_]+/gi, "SAF-T (AO)"],
  [/\bSAFT_AO_VALIDATED\b/g, "SAF-T validado"],
  [/\bSAFT_AO_EXPORTED\b/g, "SAF-T exportado"],
  [/\bENTRY_CREATED\b/g, "Lançamento criado"],
  [/\bENTRY_POSTED\b/g, "Lançamento publicado"],
  [/\bENTRY_UPDATED\b/g, "Lançamento alterado"],
  [/\bENTRY_REVERSED\b/g, "Lançamento estornado"],
  [/\bjournal_entry\b/gi, "lançamento"],
  [/\baccounting_period\b/gi, "período"],
  [/\bfixed_asset\b/gi, "activo fixo"],
  [/\bPOSTED\b/g, "publicado"],
  [/\bDRAFT\b/g, "rascunho"],
  [/\bREVERSED\b/g, "estornado"],
  [/\bCLOSED\b/g, "fechado"],
  [/\bOPEN\b/g, "aberto"],
  [/\b([A-Z]{2,}_[A-Z0-9_]{2,})\b/g, "alteração"],
];

export function sanitizeAuditSummary(summary: string | null | undefined): string {
  let out = (summary ?? "").trim();
  if (!out) return "Alteração registada no sistema.";
  out = out.replace(/\[[A-Z][A-Z0-9_ -]{1,}\]\s*/g, "");
  for (const [pattern, replacement] of TECHNICAL_SUMMARY_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

const SAFT_UI_REPLACEMENTS: Array<[RegExp, string]> = [
  [/<AddressDetail>|AddressDetail/gi, "endereço fiscal"],
  [/<CompanyID>|CompanyID/gi, "identificador da empresa"],
  [/<SoftwareValidationNumber>|SoftwareValidationNumber/gi, "Número de validação AGT"],
  [/<ProductCompanyTaxID>|ProductCompanyTaxID/gi, "NIF do produtor do software"],
  [/SOMAQUI_PRODUCER_NIF/g, "definições do escritório"],
  [/urn:OECD:StandardAuditFile-Tax:AO_[0-9_]+/gi, "SAF-T (AO)"],
  [/XSD\s+SAFTAO[0-9._]+\.xsd/gi, "norma oficial da AGT"],
  [/SAFTAO[0-9._]+\.xsd/gi, "norma oficial da AGT"],
  [/\(POSTED\)/gi, "(publicados)"],
  [/\bPOSTED\b/g, "publicado"],
];

export function sanitizeSaftNoticeForUi(message: string | null | undefined): string {
  let out = sanitizeAuditSummary(message);
  for (const [pattern, replacement] of SAFT_UI_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
