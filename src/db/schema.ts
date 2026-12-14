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

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  countryCode: text("country_code").notNull().default("AO"),
  defaultCurrency: text("default_currency").notNull().default("AOA"),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").notNull().default(true),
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
  validationStatus: text("validation_status").notNull().default("PENDING_PROFESSIONAL_REVIEW"),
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
    nif: text("nif").notNull(),
    defaultCurrency: text("default_currency").notNull().default("AOA"),
    status: text("status").notNull().default("ACTIVE"), // ACTIVE | ARCHIVED
    sectorRegime: text("sector_regime").notNull().default("COMMERCIAL_PGC"),
    chartVersionId: uuid("chart_version_id").references(() => chartVersions.id, {
      onDelete: "set null",
    }),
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
    validationStatus: text("validation_status").notNull().default("PENDING_VALIDATION"),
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
    status: text("status").notNull().default("DRAFT"), // DRAFT | SUBMITTED | POSTED | REVERSED
    totalDebitMinor: bigint("total_debit_minor", { mode: "number" }).notNull(),
    totalCreditMinor: bigint("total_credit_minor", { mode: "number" }).notNull(),
    reversalOfEntryId: uuid("reversal_of_entry_id"),
    reversedByEntryId: uuid("reversed_by_entry_id"),
    reversalReason: text("reversal_reason"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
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
