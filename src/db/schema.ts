import {
  pgTable,
  uuid,
  text,
  boolean,
  bigint,
  integer,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  countryCode: text("country_code").notNull().default("AO"),
  defaultCurrency: text("default_currency").notNull().default("AOA"),
  nif: text("nif").notNull().default(""),
  commercialName: text("commercial_name").notNull().default(""),
  address: text("address").notNull().default(""),
  city: text("city").notNull().default("Luanda"),
  province: text("province").notNull().default("Luanda"),
  phone: text("phone").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  producerNif: text("producer_nif").notNull().default(""),
  enforceSegregationOfDuties: boolean("enforce_segregation_of_duties").notNull().default(false),
  notes: text("notes").notNull().default(""),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  passwordUpdatedAt: timestamp("password_updated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const chartVersions = pgTable("chart_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  countryCode: text("country_code").notNull().default("AO"),
  scope: text("scope").notNull().default("COMMERCIAL_AND_PUBLIC_ENTERPRISES"),
  sourceDiploma: text("source_diploma").notNull(),
  sourceUrl: text("source_url").notNull().default(""),
  sourceChecksum: text("source_checksum").notNull().default(""),
  consultedAt: text("consulted_at").notNull().default(""),
  effectiveDate: text("effective_date").notNull().default(""),
  validationStatus: text("validation_status").notNull().default("VALIDATED"),
  isOfficial: boolean("is_official").notNull().default(true),
  includesClass9: boolean("includes_class_9").notNull().default(false),
  metadataJson: jsonb("metadata_json").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const chartVersionAccounts = pgTable(
  "chart_version_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    chartVersionId: uuid("chart_version_id")
      .notNull()
      .references(() => chartVersions.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    classCode: text("class_code").notNull(),
    level: integer("level").notNull(),
    parentCode: text("parent_code"),
    type: text("type").notNull(),
    normalBalance: text("normal_balance").notNull(),
    isGroupCandidate: boolean("is_group_candidate").notNull().default(false),
    isIvaExtension: boolean("is_iva_extension").notNull().default(false),
    sourceDiploma: text("source_diploma").notNull().default(""),
    sourceSection: text("source_section").notNull().default(""),
    sourceLine: integer("source_line"),
    hasSourceException: boolean("has_source_exception").notNull().default(false),
    sourceExceptionNote: text("source_exception_note"),
    notes: text("notes").notNull().default(""),
  },
  (t) => [
    uniqueIndex("chart_version_accounts_version_code_uidx").on(t.chartVersionId, t.code),
    index("chart_version_accounts_version_class_idx").on(t.chartVersionId, t.classCode),
  ]
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    activeWorkspaceId: uuid("active_workspace_id").references(() => workspaces.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)]
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // ADMIN | ACCOUNTANT | TECHNICIAN
    allCompanies: boolean("all_companies").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("workspace_members_ws_user_uidx").on(t.workspaceId, t.userId),
    index("workspace_members_user_idx").on(t.userId),
  ]
);

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    commercialName: text("commercial_name").notNull().default(""),
    nif: text("nif").notNull(),
    defaultCurrency: text("default_currency").notNull().default("AOA"),
    status: text("status").notNull().default("ACTIVE"), // ACTIVE | ARCHIVED
    sectorRegime: text("sector_regime").notNull().default("COMMERCIAL_PGC"),
    chartVersionId: uuid("chart_version_id").references(() => chartVersions.id, {
      onDelete: "set null",
    }),
    address: text("address").notNull().default(""),
    municipality: text("municipality").notNull().default(""),
    city: text("city").notNull().default(""),
    province: text("province").notNull().default(""),
    postalCode: text("postal_code").notNull().default(""),
    commercialRegistry: text("commercial_registry").notNull().default(""),
    phone: text("phone").notNull().default(""),
    contactEmail: text("contact_email").notNull().default(""),
    activityDescription: text("activity_description").notNull().default(""),
    taxEntity: text("tax_entity").notNull().default("Sede"),
    softwareValidationNumber: text("software_validation_number").notNull().default("0"),
    caePrincipal: text("cae_principal").notNull().default(""),
    regimeIva: text("regime_iva").notNull().default("GERAL"), // EXCLUSAO | SIMPLIFICADO | GERAL | CAIXA
    regimeImpostoIndustrial: text("regime_imposto_industrial").notNull().default("GERAL"),
    aipexZone: text("aipex_zone").notNull().default("NONE"), // NONE | ZONA_A | ZONA_B | ZONA_C
    grandeContribuinte: boolean("grande_contribuinte").notNull().default(false),
    fornecedorEstado: boolean("fornecedor_estado").notNull().default(false),
    entidadeCativadoraIva: boolean("entidade_cativadora_iva").notNull().default(false),
    ivaCativoRateBps: integer("iva_cativo_rate_bps").notNull().default(0),
    fiscalYearStartMonth: integer("fiscal_year_start_month").notNull().default(1),
    accountantName: text("accountant_name").notNull().default(""),
    ocpcaNumber: text("ocpca_number").notNull().default(""),
    nifStatus: text("nif_status").notNull().default("UNVERIFIED"),
    nifVerifiedAt: timestamp("nif_verified_at", { withTimezone: true }),
    nifVerificationSource: text("nif_verification_source").notNull().default(""),
    inboxEmailAlias: text("inbox_email_alias").notNull().default(""),
    monthlyRetainerMinor: bigint("monthly_retainer_minor", { mode: "number" }).notNull().default(0),
    responsibleUserId: uuid("responsible_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    closeDeadlineDay: integer("close_deadline_day").notNull().default(10),
    fixedAssetAccountConfig: jsonb("fixed_asset_account_config").notNull().default({}),
    notes: text("notes").notNull().default(""),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("companies_ws_idx").on(t.workspaceId)]
);

export const companyAccess = pgTable(
  "company_access",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("company_access_uidx").on(t.workspaceId, t.userId, t.companyId),
    index("company_access_user_idx").on(t.workspaceId, t.userId),
  ]
);

export const accountingPeriods = pgTable(
  "accounting_periods",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startDate: text("start_date").notNull(), // YYYY-MM-DD
    endDate: text("end_date").notNull(), // YYYY-MM-DD
    status: text("status").notNull().default("OPEN"), // OPEN | CLOSED
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenedBy: uuid("reopened_by").references(() => users.id, { onDelete: "set null" }),
    reopenReason: text("reopen_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("periods_ws_company_idx").on(t.workspaceId, t.companyId),
    uniqueIndex("periods_company_name_uidx").on(t.companyId, t.name),
  ]
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    chartVersionId: uuid("chart_version_id").references(() => chartVersions.id, {
      onDelete: "set null",
    }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    classCode: text("class_code").notNull().default(""),
    level: integer("level").notNull().default(2),
    type: text("type").notNull(), // ASSET | LIABILITY | EQUITY | REVENUE | EXPENSE | RESULT | MIXED
    normalBalance: text("normal_balance").notNull(), // DEBIT | CREDIT | MIXED
    parentCode: text("parent_code"),
    isOfficial: boolean("is_official").notNull().default(false),
    postingPolicy: text("posting_policy").notNull().default("UNVALIDATED"), // UNVALIDATED | AGGREGATION | POSTABLE
    postingPolicyValidated: boolean("posting_policy_validated").notNull().default(false),
    sourceReference: text("source_reference").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    validationStatus: text("validation_status").notNull().default("VALIDATED"),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("accounts_company_code_uidx").on(t.companyId, t.code),
    index("accounts_ws_company_idx").on(t.workspaceId, t.companyId),
    index("accounts_company_class_idx").on(t.companyId, t.classCode),
  ]
);

export const companyChartMigrations = pgTable(
  "company_chart_migrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    fromVersionCode: text("from_version_code"),
    toVersionCode: text("to_version_code").notNull(),
    mappingJson: jsonb("mapping_json").notNull(),
    diffJson: jsonb("diff_json").notNull(),
    status: text("status").notNull().default("APPLIED"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("company_chart_migrations_company_idx").on(t.workspaceId, t.companyId)]
);

export const accountImportBatches = pgTable(
  "account_import_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    conflictMode: text("conflict_mode").notNull().default("skip"),
    createdAccountIdsJson: jsonb("created_account_ids_json").notNull().default([]),
    updatedSnapshotsJson: jsonb("updated_snapshots_json").notNull().default([]),
    summaryJson: jsonb("summary_json").notNull().default({}),
    status: text("status").notNull().default("APPLIED"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    rolledBackBy: uuid("rolled_back_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    rolledBackAt: timestamp("rolled_back_at", { withTimezone: true }),
  },
  (t) => [index("account_import_batches_company_idx").on(t.workspaceId, t.companyId)]
);

export const journals = pgTable(
  "journals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("journals_company_code_uidx").on(t.companyId, t.code),
    index("journals_ws_company_idx").on(t.workspaceId, t.companyId),
  ]
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "restrict" }),
    docType: text("doc_type").notNull(),
    docNumber: text("doc_number").notNull(),
    docDate: text("doc_date").notNull(), // YYYY-MM-DD
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("AOA"),
    status: text("status").notNull().default("TO_PROCESS"), // TO_PROCESS | IN_REVIEW | PENDING | POSTED
    assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    notes: text("notes").notNull().default(""),
    counterpartyId: uuid("counterparty_id"),
    attachmentMeta: jsonb("attachment_meta"),
    duplicateOfDocumentId: uuid("duplicate_of_document_id"),
    duplicateReason: text("duplicate_reason"),
    duplicateReviewedBy: uuid("duplicate_reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    duplicateReviewedAt: timestamp("duplicate_reviewed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("documents_ws_company_period_idx").on(t.workspaceId, t.companyId, t.periodId),
    index("documents_dup_check_idx").on(t.companyId, t.docType, t.docNumber),
  ]
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id").references(() => accountingPeriods.id, {
      onDelete: "set null",
    }),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    dueDate: text("due_date"), // YYYY-MM-DD
    status: text("status").notNull().default("TODO"), // TODO | IN_PROGRESS | WAITING | DONE
    priority: text("priority").notNull().default("MEDIUM"), // LOW | MEDIUM | HIGH
    assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("tasks_ws_company_idx").on(t.workspaceId, t.companyId)]
);

export const entryTemplates = pgTable(
  "entry_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    linesJson: jsonb("lines_json").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("templates_ws_company_idx").on(t.workspaceId, t.companyId)]
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "restrict" }),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "restrict" }),
    entryNumber: integer("entry_number").notNull(),
    entryDate: text("entry_date").notNull(), // YYYY-MM-DD
    description: text("description").notNull(),
    sourceDocumentId: uuid("source_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    counterpartyId: uuid("counterparty_id"),
    status: text("status").notNull().default("DRAFT"), // DRAFT | SUBMITTED | POSTED | REVERSED
    totalDebitMinor: bigint("total_debit_minor", { mode: "number" }).notNull(),
    totalCreditMinor: bigint("total_credit_minor", { mode: "number" }).notNull(),
    reversalOfEntryId: uuid("reversal_of_entry_id"),
    reversedByEntryId: uuid("reversed_by_entry_id"),
    reversalReason: text("reversal_reason"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    rejectedBy: uuid("rejected_by").references(() => users.id, { onDelete: "set null" }),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    postedBy: uuid("posted_by").references(() => users.id, { onDelete: "set null" }),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("entries_company_number_uidx").on(t.companyId, t.entryNumber),
    index("entries_ws_company_period_idx").on(t.workspaceId, t.companyId, t.periodId),
    index("entries_status_idx").on(t.workspaceId, t.status),
  ]
);

export const journalEntryLines = pgTable(
  "journal_entry_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id, { onDelete: "cascade" }),
    lineNumber: integer("line_number").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    description: text("description").notNull(),
    sourceDocumentId: uuid("source_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    lineDate: text("line_date").notNull(), // YYYY-MM-DD
    debitMinor: bigint("debit_minor", { mode: "number" }).notNull().default(0),
    creditMinor: bigint("credit_minor", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    index("entry_lines_entry_idx").on(t.entryId),
    index("entry_lines_company_account_idx").on(t.workspaceId, t.companyId, t.accountId),
  ]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    summary: text("summary").notNull(),
    beforeJson: jsonb("before_json"),
    afterJson: jsonb("after_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("audit_logs_ws_created_idx").on(t.workspaceId, t.createdAt),
    index("audit_logs_entity_idx").on(t.workspaceId, t.entityType, t.entityId),
  ]
);

export const bootstrapInvitations = pgTable(
  "bootstrap_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: text("kind").notNull(), // OWNER_BOOTSTRAP | WORKSPACE_INVITE | PASSWORD_RESET
    tokenHash: text("token_hash").notNull().unique(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    targetEmail: text("target_email").notNull(),
    targetName: text("target_name").notNull().default(""),
    role: text("role"),
    allCompanies: boolean("all_companies").notNull().default(true),
    companyIdsJson: jsonb("company_ids_json"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("bootstrap_invitations_email_idx").on(t.targetEmail, t.kind),
    index("bootstrap_invitations_ws_idx").on(t.workspaceId, t.kind),
  ]
);

export const authRateLimits = pgTable(
  "auth_rate_limits",
  {
    key: text("key").primaryKey(),
    attemptCount: integer("attempt_count").notNull().default(0),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("auth_rate_limits_blocked_idx").on(t.blockedUntil)]
);

export const workspaceLicenses = pgTable(
  "workspace_licenses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .unique()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    licenseKey: text("license_key").notNull().unique(),
    planType: text("plan_type").notNull(), // TRIAL_7D | MONTHLY | ANNUAL
    status: text("status").notNull().default("ACTIVE"), // TRIAL | ACTIVE | EXPIRED | SUSPENDED
    startsAt: timestamp("starts_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    maxCompanies: integer("max_companies").notNull().default(25),
    maxUsers: integer("max_users").notNull().default(10),
    priceMinor: bigint("price_minor", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("AOA"),
    ownerEmail: text("owner_email").notNull().default(""),
    notes: text("notes").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("workspace_licenses_status_exp_idx").on(t.status, t.expiresAt)]
);

export const licenseEvents = pgTable(
  "license_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    licenseId: uuid("license_id")
      .notNull()
      .references(() => workspaceLicenses.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    previousPlan: text("previous_plan"),
    newPlan: text("new_plan"),
    previousExpiresAt: timestamp("previous_expires_at", { withTimezone: true }),
    newExpiresAt: timestamp("new_expires_at", { withTimezone: true }),
    summary: text("summary").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("license_events_ws_idx").on(t.workspaceId, t.createdAt)]
);

export const documentImportBatches = pgTable(
  "document_import_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id").references(() => accountingPeriods.id, { onDelete: "set null" }),
    fileName: text("file_name").notNull(),
    importKind: text("import_kind").notNull(),
    status: text("status").notNull().default("PROCESSED"),
    totalRows: integer("total_rows").notNull().default(0),
    validRows: integer("valid_rows").notNull().default(0),
    processedRows: integer("processed_rows").notNull().default(0),
    errorRows: integer("error_rows").notNull().default(0),
    duplicateRows: integer("duplicate_rows").notNull().default(0),
    columnMappingJson: jsonb("column_mapping_json").notNull().default({}),
    summaryJson: jsonb("summary_json").notNull().default({}),
    createdIdsJson: jsonb("created_ids_json").notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    rolledBackAt: timestamp("rolled_back_at", { withTimezone: true }),
  },
  (t) => [index("doc_import_batches_ws_idx").on(t.workspaceId, t.companyId, t.createdAt)]
);

export const documentImportRows = pgTable(
  "document_import_rows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => documentImportBatches.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    rowHash: text("row_hash").notNull(),
    rawJson: jsonb("raw_json").notNull().default({}),
    normalizedJson: jsonb("normalized_json").notNull().default({}),
    status: text("status").notNull().default("PENDING"),
    errorMessage: text("error_message"),
    duplicateReason: text("duplicate_reason"),
    createdDocumentId: uuid("created_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    createdEntryId: uuid("created_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("doc_import_rows_batch_idx").on(t.batchId, t.rowNumber),
    index("doc_import_rows_hash_idx").on(t.workspaceId, t.companyId, t.rowHash),
  ]
);

export const accountingRules = pgTable(
  "accounting_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    counterpartyPattern: text("counterparty_pattern").notNull(),
    docTypeFilter: text("doc_type_filter").notNull().default(""),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "restrict" }),
    debitAccountId: uuid("debit_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    creditAccountId: uuid("credit_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    defaultDescription: text("default_description").notNull().default(""),
    sourceEntryId: uuid("source_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    confidenceScore: integer("confidence_score").notNull().default(80),
    usageCount: integer("usage_count").notNull().default(0),
    approvedCount: integer("approved_count").notNull().default(0),
    rejectedCount: integer("rejected_count").notNull().default(0),
    version: integer("version").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("accounting_rules_ws_co_idx").on(t.workspaceId, t.companyId)]
);

export const entrySuggestions = pgTable(
  "entry_suggestions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id").references(() => accountingRules.id, { onDelete: "set null" }),
    ruleVersion: integer("rule_version").notNull().default(1),
    suggestedJournalId: uuid("suggested_journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "restrict" }),
    suggestedDescription: text("suggested_description").notNull(),
    suggestedLinesJson: jsonb("suggested_lines_json").notNull(),
    confidenceScore: integer("confidence_score").notNull().default(0),
    riskLevel: text("risk_level").notNull().default("MEDIUM"),
    explanation: text("explanation").notNull(),
    warningsJson: jsonb("warnings_json").notNull().default([]),
    status: text("status").notNull().default("PENDING_REVIEW"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    resultingEntryId: uuid("resulting_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("entry_suggestions_ws_co_idx").on(t.workspaceId, t.companyId, t.status)]
);

export const bankStatementImports = pgTable(
  "bank_statement_imports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    bankAccountId: uuid("bank_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    fileName: text("file_name").notNull(),
    statementCurrency: text("statement_currency").notNull().default("AOA"),
    totalLines: integer("total_lines").notNull().default(0),
    matchedCount: integer("matched_count").notNull().default(0),
    likelyCount: integer("likely_count").notNull().default(0),
    unmatchedCount: integer("unmatched_count").notNull().default(0),
    discrepancyCount: integer("discrepancy_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("bank_stmt_imports_ws_co_idx").on(t.workspaceId, t.companyId, t.createdAt)]
);

export const bankStatementLines = pgTable(
  "bank_statement_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    importId: uuid("import_id")
      .notNull()
      .references(() => bankStatementImports.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    lineNumber: integer("line_number").notNull(),
    txDate: text("tx_date").notNull(),
    description: text("description").notNull(),
    reference: text("reference").notNull().default(""),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    balanceAfterMinor: bigint("balance_after_minor", { mode: "number" }),
    matchStatus: text("match_status").notNull().default("UNMATCHED"),
    matchedEntryId: uuid("matched_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    matchConfidence: integer("match_confidence").notNull().default(0),
    matchExplanation: text("match_explanation").notNull().default(""),
    discrepancyMinor: bigint("discrepancy_minor", { mode: "number" }).notNull().default(0),
    bankProfile: text("bank_profile").notNull().default("GENERIC"),
    matchedEntryIdsJson: jsonb("matched_entry_ids_json").notNull().default([]),
    autoClassification: text("auto_classification").notNull().default(""),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("bank_stmt_lines_import_idx").on(t.importId, t.lineNumber)]
);

export const closeChecklistTemplates = pgTable(
  "close_checklist_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    checkKind: text("check_kind").notNull(),
    isBlocking: boolean("is_blocking").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(10),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("close_checklist_templates_ws_code_uidx").on(t.workspaceId, t.code)]
);

export const periodCloseChecks = pgTable(
  "period_close_checks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    templateId: uuid("template_id")
      .notNull()
      .references(() => closeChecklistTemplates.id, { onDelete: "cascade" }),
    isCompleted: boolean("is_completed").notNull().default(false),
    notes: text("notes").notNull().default(""),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("period_close_checks_period_tpl_uidx").on(t.periodId, t.templateId)]
);

export const clientReminders = pgTable(
  "client_reminders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id").references(() => accountingPeriods.id, { onDelete: "set null" }),
    recipientEmail: text("recipient_email").notNull().default(""),
    subject: text("subject").notNull(),
    messageBody: text("message_body").notNull(),
    pendingItemsJson: jsonb("pending_items_json").notNull().default([]),
    status: text("status").notNull().default("DRAFT_PREPARED"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "set null" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("client_reminders_ws_co_idx").on(t.workspaceId, t.companyId, t.createdAt)]
);

export const productivityEvents = pgTable(
  "productivity_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    durationMs: integer("duration_ms"),
    itemCount: integer("item_count").notNull().default(1),
    outcome: text("outcome").notNull().default("SUCCESS"),
    metadataJson: jsonb("metadata_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("productivity_events_ws_idx").on(t.workspaceId, t.eventType, t.createdAt)]
);

export const counterparties = pgTable(
  "counterparties",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // CUSTOMER | SUPPLIER | BOTH
    code: text("code").notNull(),
    name: text("name").notNull(),
    nif: text("nif").notNull(),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "set null" }),
    taxResidency: text("tax_residency").notNull().default("RESIDENT"), // RESIDENT | PERMANENT_ESTABLISHMENT | NON_RESIDENT
    countryCode: text("country_code").notNull().default("AO"),
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    province: text("province").notNull().default(""),
    postalCode: text("postal_code").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    withholdingRegime: text("withholding_regime").notNull().default("STANDARD"), // STANDARD | EXEMPT | NON_RESIDENT_6_5 | SELF_BILLING
    vatWithholdingRegime: text("vat_withholding_regime").notNull().default("NONE"), // NONE | CAPTIVE_50 | CAPTIVE_100
    selfBilling: boolean("self_billing").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("counterparties_company_code_uidx").on(t.companyId, t.code),
    index("counterparties_ws_company_kind_idx").on(t.workspaceId, t.companyId, t.kind),
  ]
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("password_reset_tokens_user_idx").on(t.userId)]
);

// === FASE 1: Tabelas Fiscais Versionadas, Demonstrações Financeiras, Folha, Activos Fixos, E-Fatura e Inventários ===

export const taxRuleSets = pgTable(
  "tax_rule_sets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    domain: text("domain").notNull(), // IRT | INSS | IVA | WITHHOLDINGS | INDUSTRIAL_TAX | FIXED_ASSETS
    versionLabel: text("version_label").notNull(),
    legalReference: text("legal_reference").notNull(),
    effectiveFrom: text("effective_from").notNull(),
    effectiveTo: text("effective_to"),
    rulesJson: jsonb("rules_json").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("tax_rule_sets_domain_eff_idx").on(t.domain, t.effectiveFrom)]
);

export const exchangeRates = pgTable(
  "exchange_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    rateDate: text("rate_date").notNull(),
    currencyCode: text("currency_code").notNull(),
    rateToAoaMicro: bigint("rate_to_aoa_micro", { mode: "number" }).notNull(),
    source: text("source").notNull().default("BNA"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("exchange_rates_ws_date_ccy_uidx").on(t.workspaceId, t.rateDate, t.currencyCode)]
);

export const financialStatementNotes = pgTable(
  "financial_statement_notes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    noteNumber: integer("note_number").notNull(),
    title: text("title").notNull(),
    autoContent: text("auto_content").notNull().default(""),
    editedContent: text("edited_content").notNull().default(""),
    version: integer("version").notNull().default(1),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("fs_notes_period_num_uidx").on(t.periodId, t.noteNumber)]
);

export const taxWithholdingItems = pgTable(
  "tax_withholding_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    counterpartyId: uuid("counterparty_id").references(() => counterparties.id, {
      onDelete: "set null",
    }),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    taxType: text("tax_type").notNull(),
    direction: text("direction").notNull().default("PURCHASE"),
    regime: text("regime").notNull().default("RESIDENT"),
    counterpartyName: text("counterparty_name").notNull().default(""),
    counterpartyNif: text("counterparty_nif").notNull().default(""),
    documentNumber: text("document_number").notNull().default(""),
    documentDate: text("document_date").notNull(),
    grossMinor: bigint("gross_minor", { mode: "number" }).notNull(),
    vatRateBps: integer("vat_rate_bps").notNull().default(0),
    vatMinor: bigint("vat_minor", { mode: "number" }).notNull().default(0),
    vatCaptiveRateBps: integer("vat_captive_rate_bps").notNull().default(0),
    vatCaptiveMinor: bigint("vat_captive_minor", { mode: "number" }).notNull().default(0),
    withholdingRateBps: integer("withholding_rate_bps").notNull().default(0),
    withholdingMinor: bigint("withholding_minor", { mode: "number" }).notNull().default(0),
    netPayableMinor: bigint("net_payable_minor", { mode: "number" }).notNull(),
    exemptionReason: text("exemption_reason").notNull().default(""),
    cdtCountryCode: text("cdt_country_code").notNull().default(""),
    selfBillingDeadline: text("self_billing_deadline"),
    status: text("status").notNull().default("OPEN"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("tax_withholding_ws_co_period_idx").on(t.workspaceId, t.companyId, t.periodId)]
);

export const vatAgtPrefillImports = pgTable(
  "vat_agt_prefill_imports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    sourceFilename: text("source_filename").notNull(),
    totalAgtLines: integer("total_agt_lines").notNull().default(0),
    matchedLines: integer("matched_lines").notNull().default(0),
    divergentLines: integer("divergent_lines").notNull().default(0),
    reportJson: jsonb("report_json").notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("vat_agt_prefill_period_idx").on(t.companyId, t.periodId, t.createdAt)]
);

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    fullName: text("full_name").notNull(),
    nif: text("nif").notNull().default(""),
    inssNumber: text("inss_number").notNull().default(""),
    roleTitle: text("role_title").notNull().default(""),
    roleType: text("role_type").notNull().default("EMPLOYEE"), // EMPLOYEE | BOARD_MEMBER
    admissionDate: text("admission_date").notNull().default(""),
    birthDate: text("birth_date").notNull().default(""),
    baseSalaryMinor: bigint("base_salary_minor", { mode: "number" }).notNull().default(0),
    foodAllowanceMinor: bigint("food_allowance_minor", { mode: "number" }).notNull().default(0),
    transportAllowanceMinor: bigint("transport_allowance_minor", { mode: "number" })
      .notNull()
      .default(0),
    familyAllowanceMinor: bigint("family_allowance_minor", { mode: "number" })
      .notNull()
      .default(0),
    otherTaxableMinor: bigint("other_taxable_minor", { mode: "number" }).notNull().default(0),
    irtExemptReason: text("irt_exempt_reason").notNull().default("NONE"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("employees_company_code_uidx").on(t.companyId, t.code)]
);

export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    ruleVersion: text("rule_version").notNull().default("IRT_OGE_2026+INSS_DP_227_18"),
    status: text("status").notNull().default("DRAFT"),
    employeeCount: integer("employee_count").notNull().default(0),
    totalGrossMinor: bigint("total_gross_minor", { mode: "number" }).notNull().default(0),
    totalInssEmployeeMinor: bigint("total_inss_employee_minor", { mode: "number" })
      .notNull()
      .default(0),
    totalInssEmployerMinor: bigint("total_inss_employer_minor", { mode: "number" })
      .notNull()
      .default(0),
    totalIrtMinor: bigint("total_irt_minor", { mode: "number" }).notNull().default(0),
    totalNetMinor: bigint("total_net_minor", { mode: "number" }).notNull().default(0),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("payroll_runs_co_period_idx").on(t.workspaceId, t.companyId, t.periodId)]
);

export const payrollItems = pgTable(
  "payroll_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    employeeName: text("employee_name").notNull(),
    employeeNif: text("employee_nif").notNull().default(""),
    baseSalaryMinor: bigint("base_salary_minor", { mode: "number" }).notNull().default(0),
    foodAllowanceMinor: bigint("food_allowance_minor", { mode: "number" }).notNull().default(0),
    transportAllowanceMinor: bigint("transport_allowance_minor", { mode: "number" })
      .notNull()
      .default(0),
    familyAllowanceMinor: bigint("family_allowance_minor", { mode: "number" })
      .notNull()
      .default(0),
    otherTaxableMinor: bigint("other_taxable_minor", { mode: "number" }).notNull().default(0),
    vacationChristmasMinor: bigint("vacation_christmas_minor", { mode: "number" })
      .notNull()
      .default(0),
    grossMinor: bigint("gross_minor", { mode: "number" }).notNull().default(0),
    inssBaseMinor: bigint("inss_base_minor", { mode: "number" }).notNull().default(0),
    inssEmployeeMinor: bigint("inss_employee_minor", { mode: "number" }).notNull().default(0),
    inssEmployerMinor: bigint("inss_employer_minor", { mode: "number" }).notNull().default(0),
    irtTaxableMinor: bigint("irt_taxable_minor", { mode: "number" }).notNull().default(0),
    irtBracketIndex: integer("irt_bracket_index").notNull().default(1),
    irtMinor: bigint("irt_minor", { mode: "number" }).notNull().default(0),
    netSalaryMinor: bigint("net_salary_minor", { mode: "number" }).notNull().default(0),
    breakdownJson: jsonb("breakdown_json").notNull().default({}),
  },
  (t) => [index("payroll_items_run_idx").on(t.runId)]
);

export const industrialTaxFilings = pgTable(
  "industrial_tax_filings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    fiscalYear: integer("fiscal_year").notNull(),
    regime: text("regime").notNull().default("GERAL"),
    accountingResultMinor: bigint("accounting_result_minor", { mode: "number" })
      .notNull()
      .default(0),
    additionsMinor: bigint("additions_minor", { mode: "number" }).notNull().default(0),
    deductionsMinor: bigint("deductions_minor", { mode: "number" }).notNull().default(0),
    priorLossesAppliedMinor: bigint("prior_losses_applied_minor", { mode: "number" })
      .notNull()
      .default(0),
    taxableProfitMinor: bigint("taxable_profit_minor", { mode: "number" }).notNull().default(0),
    taxRateBps: integer("tax_rate_bps").notNull().default(2500),
    collectedTaxMinor: bigint("collected_tax_minor", { mode: "number" }).notNull().default(0),
    autonomousTaxMinor: bigint("autonomous_tax_minor", { mode: "number" }).notNull().default(0),
    provisionalPaidMinor: bigint("provisional_paid_minor", { mode: "number" }).notNull().default(0),
    withholdingsCreditMinor: bigint("withholdings_credit_minor", { mode: "number" })
      .notNull()
      .default(0),
    payableOrRefundableMinor: bigint("payable_or_refundable_minor", { mode: "number" })
      .notNull()
      .default(0),
    adjustmentsJson: jsonb("adjustments_json").notNull().default({}),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("DRAFT"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("industrial_tax_company_year_uidx").on(t.companyId, t.fiscalYear)]
);

export const taxLossCarryforwards = pgTable(
  "tax_loss_carryforwards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    originYear: integer("origin_year").notNull(),
    expiresYear: integer("expires_year").notNull(),
    originalLossMinor: bigint("original_loss_minor", { mode: "number" }).notNull(),
    utilizedMinor: bigint("utilized_minor", { mode: "number" }).notNull().default(0),
    remainingMinor: bigint("remaining_minor", { mode: "number" }).notNull(),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("tax_loss_co_origin_uidx").on(t.companyId, t.originYear)]
);

export const fixedAssets = pgTable(
  "fixed_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    assetCode: text("asset_code").notNull(),
    description: text("description").notNull(),
    caeCode: text("cae_code").notNull().default(""),
    categoryCode: text("category_code").notNull().default("G-08"),
    assetAccountId: uuid("asset_account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),
    accumDeprAccountId: uuid("accum_depr_account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),
    deprExpenseAccountId: uuid("depr_expense_account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),
    acquisitionDate: text("acquisition_date").notNull(),
    startUseDate: text("start_use_date").notNull(),
    acquisitionCostMinor: bigint("acquisition_cost_minor", { mode: "number" }).notNull(),
    residualValueMinor: bigint("residual_value_minor", { mode: "number" }).notNull().default(0),
    accountingRateBps: integer("accounting_rate_bps").notNull(),
    fiscalMaxRateBps: integer("fiscal_max_rate_bps").notNull(),
    accumulatedDeprMinor: bigint("accumulated_depr_minor", { mode: "number" }).notNull().default(0),
    status: text("status").notNull().default("ACTIVE"),
    disposalDate: text("disposal_date"),
    disposalProceedsMinor: bigint("disposal_proceeds_minor", { mode: "number" }),
    gainLossMinor: bigint("gain_loss_minor", { mode: "number" }),
    disposalReason: text("disposal_reason"),
    disposalReasonDetail: text("disposal_reason_detail"),
    disposalNetBookValueMinor: bigint("disposal_net_book_value_minor", { mode: "number" }),
    disposalProceedsAccountKind: text("disposal_proceeds_account_kind"),
    disposalProceedsAccountId: uuid("disposal_proceeds_account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),
    disposalJournalEntryId: uuid("disposal_journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    disposalDeprEntryId: uuid("disposal_depr_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    disposalPeriodId: uuid("disposal_period_id").references(() => accountingPeriods.id, {
      onDelete: "set null",
    }),
    disposedBy: uuid("disposed_by").references(() => users.id, { onDelete: "set null" }),
    disposedAt: timestamp("disposed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("fixed_assets_co_code_uidx").on(t.companyId, t.assetCode)]
);

export const fixedAssetDepreciations = pgTable(
  "fixed_asset_depreciations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => fixedAssets.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    fiscalAllowedMinor: bigint("fiscal_allowed_minor", { mode: "number" }).notNull(),
    excessNonDeductibleMinor: bigint("excess_non_deductible_minor", { mode: "number" })
      .notNull()
      .default(0),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    isDisposalProRata: boolean("is_disposal_pro_rata").notNull().default(false),
    isReversed: boolean("is_reversed").notNull().default(false),
    reversedByEntryId: uuid("reversed_by_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("fixed_asset_depr_asset_period_active_uidx")
      .on(t.assetId, t.periodId)
      .where(sql`${t.isReversed} = false`),
  ]
);

export const fixedAssetDisposalEvents = pgTable(
  "fixed_asset_disposal_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => fixedAssets.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(), // DISPOSED | REVERSED
    eventDate: text("event_date").notNull(),
    periodId: uuid("period_id").references(() => accountingPeriods.id, {
      onDelete: "set null",
    }),
    reason: text("reason").notNull(),
    reasonDetail: text("reason_detail").notNull().default(""),
    acquisitionCostMinor: bigint("acquisition_cost_minor", { mode: "number" }).notNull(),
    accumulatedDeprMinor: bigint("accumulated_depr_minor", { mode: "number" }).notNull(),
    proRataDeprMinor: bigint("pro_rata_depr_minor", { mode: "number" }).notNull().default(0),
    netBookValueMinor: bigint("net_book_value_minor", { mode: "number" }).notNull(),
    proceedsMinor: bigint("proceeds_minor", { mode: "number" }).notNull().default(0),
    gainLossMinor: bigint("gain_loss_minor", { mode: "number" }).notNull().default(0),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    deprJournalEntryId: uuid("depr_journal_entry_id").references(() => journalEntries.id, {
      onDelete: "set null",
    }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("fixed_asset_disposal_events_ws_co_idx").on(t.workspaceId, t.companyId, t.createdAt),
    index("fixed_asset_disposal_events_asset_idx").on(t.assetId, t.createdAt),
  ]
);

export const einvoiceSeries = pgTable(
  "einvoice_series",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    seriesCode: text("series_code").notNull(),
    docType: text("doc_type").notNull().default("FT"),
    agtSeriesRef: text("agt_series_ref").notNull().default(""),
    lastSequence: integer("last_sequence").notNull().default(0),
    lastCommunicatedAt: timestamp("last_communicated_at", { withTimezone: true }),
    status: text("status").notNull().default("READY"),
    environment: text("environment").notNull().default("HOMOLOGACAO"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("einvoice_series_co_code_uidx").on(t.companyId, t.seriesCode, t.docType)]
);

export const einvoiceBatches = pgTable(
  "einvoice_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id").references(() => accountingPeriods.id, { onDelete: "set null" }),
    batchRef: text("batch_ref").notNull(),
    invoiceCount: integer("invoice_count").notNull().default(0),
    payloadJson: jsonb("payload_json").notNull().default({}),
    jwsHeaderJson: jsonb("jws_header_json").notNull().default({}),
    jwsSignatureStatus: text("jws_signature_status").notNull().default("UNSIGNED_AWAITING_CERT"),
    submissionStatus: text("submission_status").notNull().default("PREPARED"),
    agtResponseJson: jsonb("agt_response_json").notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  }
);

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    fiscalYear: integer("fiscal_year").notNull(),
    productCode: text("product_code").notNull(),
    description: text("description").notNull(),
    category: text("category").notNull().default("M"),
    unitOfMeasure: text("unit_of_measure").notNull().default("UN"),
    quantityMilli: bigint("quantity_milli", { mode: "number" }).notNull().default(0),
    unitCostMinor: bigint("unit_cost_minor", { mode: "number" }).notNull().default(0),
    totalValueMinor: bigint("total_value_minor", { mode: "number" }).notNull().default(0),
    accountCode: text("account_code").notNull().default("26.1"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("inventory_items_co_year_code_uidx").on(t.companyId, t.fiscalYear, t.productCode)]
);

// === FASE 2: Arquivo Digital Privado Encriptado, OCR/QR, Recorrentes e Importador SAF-T ===

export const documentFiles = pgTable(
  "document_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    storageDriver: text("storage_driver").notNull().default("ENCRYPTED_VAULT"),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    encryptionIv: text("encryption_iv").notNull().default(""),
    encryptionTag: text("encryption_tag").notNull().default(""),
    contentEncryptedBase64: text("content_encrypted_base64").notNull().default(""),
    ingestionChannel: text("ingestion_channel").notNull().default("WEB_UPLOAD"),
    ocrStatus: text("ocr_status").notNull().default("EXTRACTED"),
    ocrExtractedJson: jsonb("ocr_extracted_json").notNull().default({}),
    ocrConfidence: integer("ocr_confidence").notNull().default(0),
    semanticDuplicateOfId: uuid("semantic_duplicate_of_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    semanticDuplicateReason: text("semantic_duplicate_reason").notNull().default(""),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("document_files_ws_co_idx").on(t.workspaceId, t.companyId, t.createdAt),
    index("document_files_doc_idx").on(t.documentId),
  ]
);

export const recurringEntryTemplates = pgTable(
  "recurring_entry_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull().default("RECORRENTE"),
    frequency: text("frequency").notNull().default("MONTHLY"),
    dayOfMonth: integer("day_of_month").notNull().default(1),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    totalInstallments: integer("total_installments"),
    executedCount: integer("executed_count").notNull().default(0),
    linesJson: jsonb("lines_json").notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    lastRunPeriodId: uuid("last_run_period_id").references(() => accountingPeriods.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("recurring_templates_ws_co_idx").on(t.workspaceId, t.companyId)]
);

export const saftImportBatches = pgTable(
  "saft_import_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    periodId: uuid("period_id").references(() => accountingPeriods.id, { onDelete: "set null" }),
    sourceSoftware: text("source_software").notNull().default("SAF-T (AO)"),
    saftType: text("saft_type").notNull().default("F"),
    filename: text("filename").notNull(),
    totalInvoices: integer("total_invoices").notNull().default(0),
    importedEntries: integer("imported_entries").notNull().default(0),
    skippedDuplicates: integer("skipped_duplicates").notNull().default(0),
    summaryJson: jsonb("summary_json").notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("saft_import_batches_co_idx").on(t.workspaceId, t.companyId, t.createdAt)]
);

// === FASE 3: Portal do Cliente, Calendário Fiscal Vivo & Rentabilidade ===

export const clientPortalLinks = pgTable(
  "client_portal_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label").notNull().default("Portal do Empresário"),
    whatsappPhone: text("whatsapp_phone").notNull().default(""),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("client_portal_links_co_idx").on(t.workspaceId, t.companyId)]
);

export const fiscalObligations = pgTable(
  "fiscal_obligations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    obligationCode: text("obligation_code").notNull(),
    title: text("title").notNull(),
    legalBasis: text("legal_basis").notNull().default(""),
    fiscalYear: integer("fiscal_year").notNull(),
    referenceMonth: integer("reference_month"),
    dueDate: text("due_date").notNull(),
    extendedDueDate: text("extended_due_date"),
    extensionNote: text("extension_note").notNull().default(""),
    assignedUserId: uuid("assigned_user_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status").notNull().default("PENDING"),
    slaHoursBudget: integer("sla_hours_budget").notNull().default(2),
    timeSpentMinutes: integer("time_spent_minutes").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("fiscal_obligations_ws_due_idx").on(t.workspaceId, t.dueDate, t.status)]
);
