import { z } from "zod";
import { isValidSoftwareValidationNumber, validateAngolanNif } from "./angola-tax";
import { MIN_PASSWORD_LENGTH } from "./default-password";

export const ROLE_VALUES = ["ADMIN", "ACCOUNTANT", "TECHNICIAN"] as const;
export type Role = (typeof ROLE_VALUES)[number];

export const COMPANY_STATUS_VALUES = ["ACTIVE", "ARCHIVED"] as const;
export type CompanyStatus = (typeof COMPANY_STATUS_VALUES)[number];

export const PERIOD_STATUS_VALUES = ["OPEN", "CLOSED"] as const;
export type PeriodStatus = (typeof PERIOD_STATUS_VALUES)[number];

export const ACCOUNT_TYPE_VALUES = [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "REVENUE",
  "EXPENSE",
  "RESULT",
  "MIXED",
] as const;
export type AccountType = (typeof ACCOUNT_TYPE_VALUES)[number];

export const NORMAL_BALANCE_VALUES = ["DEBIT", "CREDIT", "MIXED"] as const;
export type NormalBalance = (typeof NORMAL_BALANCE_VALUES)[number];

export const POSTING_POLICY_VALUES = ["UNVALIDATED", "AGGREGATION", "POSTABLE"] as const;
export type PostingPolicy = (typeof POSTING_POLICY_VALUES)[number];

export const SECTOR_REGIME_VALUES = ["COMMERCIAL_PGC", "OTHER_CUSTOM"] as const;
export type SectorRegime = (typeof SECTOR_REGIME_VALUES)[number];

export const LICENSE_PLAN_VALUES = ["TRIAL_7D", "MONTHLY", "ANNUAL"] as const;
export type LicensePlan = (typeof LICENSE_PLAN_VALUES)[number];

export const LICENSE_STATUS_VALUES = ["TRIAL", "ACTIVE", "EXPIRED", "SUSPENDED"] as const;
export type LicenseStatus = (typeof LICENSE_STATUS_VALUES)[number];

export const DOCUMENT_STATUS_VALUES = [
  "TO_PROCESS",
  "IN_REVIEW",
  "PENDING",
  "POSTED",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUS_VALUES)[number];

export const TASK_STATUS_VALUES = ["TODO", "IN_PROGRESS", "WAITING", "DONE"] as const;
export type TaskStatus = (typeof TASK_STATUS_VALUES)[number];

export const TASK_PRIORITY_VALUES = ["LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITY_VALUES)[number];

export const ENTRY_STATUS_VALUES = ["DRAFT", "SUBMITTED", "POSTED", "REVERSED"] as const;
export type EntryStatus = (typeof ENTRY_STATUS_VALUES)[number];

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const COUNTERPARTY_KIND_VALUES = ["CUSTOMER", "SUPPLIER", "BOTH"] as const;
export type CounterpartyKind = (typeof COUNTERPARTY_KIND_VALUES)[number];

export const TAX_RESIDENCY_VALUES = [
  "RESIDENT",
  "PERMANENT_ESTABLISHMENT",
  "NON_RESIDENT",
] as const;
export type TaxResidency = (typeof TAX_RESIDENCY_VALUES)[number];

export const WITHHOLDING_REGIME_VALUES = [
  "STANDARD",
  "EXEMPT",
  "NON_RESIDENT_6_5",
  "SELF_BILLING",
] as const;

export const VAT_WITHHOLDING_VALUES = ["NONE", "CAPTIVE_50", "CAPTIVE_100"] as const;
export const REGIME_IVA_VALUES = ["EXCLUSAO", "SIMPLIFICADO", "GERAL", "CAIXA"] as const;
export const REGIME_II_VALUES = [
  "GERAL",
  "SIMPLIFICADO",
  "AGRICOLA_PESCAS",
  "BANCA_SEGUROS_TELECOM_PETROLEO",
] as const;
export const AIPEX_ZONE_VALUES = ["NONE", "ZONA_A", "ZONA_B", "ZONA_C"] as const;
export const NIF_STATUS_VALUES = ["UNVERIFIED", "ACTIVE", "SUSPENDED", "CEASED"] as const;

export const strongPasswordSchema = z
  .string()
  .min(12, "A palavra-passe deve ter pelo menos 12 caracteres.")
  .max(128, "A palavra-passe excede o limite máximo de 128 caracteres.")
  .refine((v) => /[a-z]/.test(v), "Inclua pelo menos uma letra minúscula.")
  .refine((v) => /[A-Z]/.test(v), "Inclua pelo menos uma letra maiúscula.")
  .refine((v) => /\d/.test(v), "Inclua pelo menos um dígito numérico.")
  .refine((v) => /[^A-Za-z0-9]/.test(v), "Inclua pelo menos um símbolo especial (ex.: !@#$%).");

export const userPasswordSchema = z
  .string()
  .min(
    MIN_PASSWORD_LENGTH,
    `A palavra-passe deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`
  )
  .max(128, "A palavra-passe excede o limite máximo de 128 caracteres.");

export const angolanNifSchema = z
  .string()
  .trim()
  .superRefine((val, ctx) => {
    const res = validateAngolanNif(val);
    if (!res.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: res.error ?? "NIF angolano inválido.",
      });
    }
  })
  .transform((val) => validateAngolanNif(val).normalized);

export const loginSchema = z.object({
  email: z.string().trim().email("Indique um e-mail válido."),
  password: z
    .string()
    .min(
      MIN_PASSWORD_LENGTH,
      `A palavra-passe deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`
    ),
});

export const registerWorkspaceSchema = z.object({
  workspaceName: z.string().trim().min(2, "Indique o nome do escritório.").max(120),
  adminName: z.string().trim().min(2, "Indique o seu nome completo.").max(120),
  email: z.string().trim().email("Indique um e-mail válido."),
  password: strongPasswordSchema,
});

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "Nome obrigatório.").max(120),
  email: z.string().trim().email("E-mail inválido."),
  password: z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => !v || v.length >= MIN_PASSWORD_LENGTH,
      `A palavra-passe deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`
    )
    .refine(
      (v) => !v || v.length <= 128,
      "A palavra-passe excede o limite máximo de 128 caracteres."
    ),
  role: z.enum(ROLE_VALUES),
  allCompanies: z.boolean().default(true),
  companyIds: z.array(z.string().uuid()).optional(),
});

export const updateMemberSchema = z.object({
  role: z.enum(ROLE_VALUES).optional(),
  allCompanies: z.boolean().optional(),
  companyIds: z.array(z.string().uuid()).optional(),
  isActive: z.boolean().optional(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Indique um e-mail válido."),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, "Token de recuperação inválido."),
  newPassword: strongPasswordSchema,
});

export const workspaceSettingsSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  nif: z.string().trim().max(40).optional(),
  producerNif: z
    .string()
    .trim()
    .max(40)
    .refine(
      (v) => v === "" || validateAngolanNif(v).valid,
      "NIF do produtor inválido (use 10 dígitos começando por 5 ou deixe em branco)."
    )
    .optional(),
  address: z.string().trim().max(240).optional(),
  city: z.string().trim().max(80).optional(),
  province: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  contactEmail: z.string().trim().max(120).optional(),
  enforceSegregationOfDuties: z.boolean().optional(),
});

export const ownerBootstrapSchema = z.object({
  bootstrapToken: z.string().trim().min(16, "Token de inicialização inválido."),
  workspaceName: z.string().trim().min(2, "Indique o nome do escritório.").max(120),
  adminName: z.string().trim().min(2, "Indique o nome completo do proprietário.").max(120),
  email: z.string().trim().email("Indique um e-mail profissional válido."),
  password: strongPasswordSchema,
});

export const acceptInviteSchema = z.object({
  token: z.string().trim().min(16, "Convite inválido ou em falta."),
  name: z.string().trim().min(2, "Indique o seu nome completo.").max(120).optional(),
  password: userPasswordSchema,
});

export const createInviteSchema = z.object({
  email: z.string().trim().email("Indique um e-mail válido."),
  name: z.string().trim().min(2, "Indique o nome do colaborador.").max(120),
  role: z.enum(ROLE_VALUES),
  allCompanies: z.boolean().default(true),
  companyIds: z.array(z.string().uuid()).optional(),
  expiresInHours: z.number().int().min(1).max(168).optional().default(72),
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(MIN_PASSWORD_LENGTH, "Indique a palavra-passe actual."),
  newPassword: userPasswordSchema,
});

export const companySchema = z.object({
  name: z.string().trim().min(2, "Indique a denominação da empresa.").max(160),
  commercialName: z.string().trim().max(160).optional().default(""),
  nif: angolanNifSchema,
  defaultCurrency: z.string().trim().min(3).max(6).default("AOA"),
  sectorRegime: z.enum(SECTOR_REGIME_VALUES).optional().default("COMMERCIAL_PGC"),
  address: z.string().trim().max(240).optional().default(""),
  municipality: z.string().trim().max(80).optional().default(""),
  city: z.string().trim().max(80).optional().default(""),
  province: z.string().trim().max(80).optional().default(""),
  postalCode: z.string().trim().max(20).optional().default(""),
  commercialRegistry: z.string().trim().max(80).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  contactEmail: z.string().trim().max(120).optional().default(""),
  activityDescription: z.string().trim().max(300).optional().default(""),
  taxEntity: z.string().trim().max(20).optional().default("Sede"),
  softwareValidationNumber: z
    .string()
    .trim()
    .max(40)
    .optional()
    .default("0")
    .refine(
      (v) => isValidSoftwareValidationNumber(v),
      'SoftwareValidationNumber inválido. Use "0" ou formato oficial AGT "NNN/AGT/AAAA".'
    ),
  caePrincipal: z.string().trim().max(20).optional().default(""),
  regimeIva: z.enum(REGIME_IVA_VALUES).optional().default("GERAL"),
  regimeImpostoIndustrial: z.enum(REGIME_II_VALUES).optional().default("GERAL"),
  aipexZone: z.enum(AIPEX_ZONE_VALUES).optional().default("NONE"),
  grandeContribuinte: z.boolean().optional().default(false),
  fornecedorEstado: z.boolean().optional().default(false),
  entidadeCativadoraIva: z.boolean().optional().default(false),
  ivaCativoRateBps: z.number().int().refine((v) => [0, 5000, 10000].includes(v), "Taxa de IVA cativo inválida (use 0%, 50% ou 100%).").optional().default(0),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional().default(1),
  accountantName: z.string().trim().max(120).optional().default(""),
  ocpcaNumber: z.string().trim().max(40).optional().default(""),
  nifStatus: z.enum(NIF_STATUS_VALUES).optional().default("UNVERIFIED"),
  provisionFiscalSubaccounts: z.boolean().optional().default(false),
  responsibleUserId: z.string().uuid().optional().nullable(),
  closeDeadlineDay: z.number().int().min(1).max(28).optional().default(10),
  notes: z.string().trim().max(2000).optional().default(""),
  seedStarterChart: z.boolean().optional().default(true),
  chartVersionCode: z.string().trim().max(64).optional(),
});

export const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  commercialName: z.string().trim().max(160).optional(),
  nif: angolanNifSchema.optional(),
  defaultCurrency: z.string().trim().min(3).max(6).optional(),
  address: z.string().trim().max(240).optional(),
  municipality: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  province: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(20).optional(),
  commercialRegistry: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  contactEmail: z.string().trim().max(120).optional(),
  activityDescription: z.string().trim().max(300).optional(),
  taxEntity: z.string().trim().max(20).optional(),
  softwareValidationNumber: z
    .string()
    .trim()
    .max(40)
    .refine(
      (v) => isValidSoftwareValidationNumber(v),
      'SoftwareValidationNumber inválido. Use "0" ou formato oficial AGT "NNN/AGT/AAAA".'
    )
    .optional(),
  caePrincipal: z.string().trim().max(20).optional(),
  regimeIva: z.enum(REGIME_IVA_VALUES).optional(),
  regimeImpostoIndustrial: z.enum(REGIME_II_VALUES).optional(),
  aipexZone: z.enum(AIPEX_ZONE_VALUES).optional(),
  grandeContribuinte: z.boolean().optional(),
  fornecedorEstado: z.boolean().optional(),
  entidadeCativadoraIva: z.boolean().optional(),
  ivaCativoRateBps: z.number().int().refine((v) => [0, 5000, 10000].includes(v), "Taxa de IVA cativo inválida (use 0%, 50% ou 100%).").optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
  accountantName: z.string().trim().max(120).optional(),
  ocpcaNumber: z.string().trim().max(40).optional(),
  nifStatus: z.enum(NIF_STATUS_VALUES).optional(),
  monthlyRetainerMinor: z.number().int().min(0).optional(),
  responsibleUserId: z.string().uuid().optional().nullable(),
  closeDeadlineDay: z.number().int().min(1).max(28).optional(),
  status: z.enum(COMPANY_STATUS_VALUES).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const counterpartySchema = z
  .object({
    companyId: z.string().uuid("Empresa inválida."),
    kind: z.enum(COUNTERPARTY_KIND_VALUES),
    code: z
      .string()
      .trim()
      .min(1, "Indique o código do terceiro (ex.: CLI-001 ou FOR-001).")
      .max(30)
      .regex(/^[A-Za-z0-9._\-]+$/, "Código deve conter apenas letras, números, ponto, hífen ou underscore."),
    name: z.string().trim().min(2, "Indique o nome / denominação do terceiro.").max(160),
    nif: z.string().trim().min(5, "Indique o NIF do terceiro.").max(30),
    accountId: z.string().uuid().optional().nullable(),
    taxResidency: z.enum(TAX_RESIDENCY_VALUES).optional().default("RESIDENT"),
    countryCode: z
      .string()
      .trim()
      .length(2, "Use código ISO de 2 letras (ex.: AO, PT, ZA).")
      .transform((v) => v.toUpperCase())
      .optional()
      .default("AO"),
    address: z.string().trim().max(210).optional().default(""),
    city: z.string().trim().max(50).optional().default(""),
    province: z.string().trim().max(50).optional().default(""),
    postalCode: z.string().trim().max(20).optional().default(""),
    phone: z.string().trim().max(30).optional().default(""),
    email: z.string().trim().max(120).optional().default(""),
    withholdingRegime: z.enum(WITHHOLDING_REGIME_VALUES).optional().default("STANDARD"),
    vatWithholdingRegime: z.enum(VAT_WITHHOLDING_VALUES).optional().default("NONE"),
    selfBilling: z.boolean().optional().default(false),
    notes: z.string().trim().max(1000).optional().default(""),
  })
  .superRefine((data, ctx) => {
    const allowForeign = data.taxResidency === "NON_RESIDENT" || data.countryCode !== "AO";
    const check = validateAngolanNif(data.nif, { allowForeign, countryCode: data.countryCode });
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["nif"],
        message: check.error ?? "NIF do terceiro inválido.",
      });
    }
  });

export const updateCounterpartySchema = z.object({
  kind: z.enum(COUNTERPARTY_KIND_VALUES).optional(),
  name: z.string().trim().min(2).max(160).optional(),
  nif: z.string().trim().min(5).max(30).optional(),
  accountId: z.string().uuid().optional().nullable(),
  taxResidency: z.enum(TAX_RESIDENCY_VALUES).optional(),
  countryCode: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase())
    .optional(),
  address: z.string().trim().max(210).optional(),
  city: z.string().trim().max(50).optional(),
  province: z.string().trim().max(50).optional(),
  postalCode: z.string().trim().max(20).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().max(120).optional(),
  withholdingRegime: z.enum(WITHHOLDING_REGIME_VALUES).optional(),
  vatWithholdingRegime: z.enum(VAT_WITHHOLDING_VALUES).optional(),
  selfBilling: z.boolean().optional(),
  isActive: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const closePeriodSchema = z.object({
  overrideBlockers: z.boolean().optional().default(false),
  overrideReason: z.string().trim().max(500).optional(),
});

export const rejectEntrySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Indique o motivo da devolução/rejeição (mínimo 5 caracteres).")
    .max(500),
});

export const adminCreateClientSchema = z.object({
  workspaceName: z.string().trim().min(2, "Indique o nome do escritório/empresa.").max(160),
  commercialName: z.string().trim().max(160).optional().default(""),
  nif: z.string().trim().max(40).optional().default(""),
  address: z.string().trim().max(240).optional().default(""),
  city: z.string().trim().max(80).optional().default("Luanda"),
  province: z.string().trim().max(80).optional().default("Luanda"),
  phone: z.string().trim().max(40).optional().default(""),
  contactEmail: z.string().trim().email("E-mail de contacto inválido.").optional().or(z.literal("")),
  workspaceNotes: z.string().trim().max(2000).optional().default(""),
  ownerName: z.string().trim().min(2, "Indique o nome do utilizador principal.").max(120),
  ownerEmail: z.string().trim().email("Indique um e-mail válido para o utilizador."),
  initialPassword: z.string().optional(),
  planType: z.enum(LICENSE_PLAN_VALUES),
  months: z.number().int().min(1, "Escolha pelo menos 1 mês.").max(36, "Máximo de 36 meses por emissão.").optional().default(1),
  maxCompanies: z.number().int().min(1).max(5000).optional().default(25),
  maxUsers: z.number().int().min(1).max(1000).optional().default(1000),
  priceMinor: z.number().int().nonnegative().optional().default(0),
  licenseNotes: z.string().trim().max(1000).optional().default(""),
  createInitialCompany: z.boolean().optional().default(true),
  companySectorRegime: z.enum(SECTOR_REGIME_VALUES).optional().default("COMMERCIAL_PGC"),
});

export const adminUpdateLicenseSchema = z.object({
  planType: z.enum(LICENSE_PLAN_VALUES).optional(),
  months: z.number().int().min(1, "Escolha pelo menos 1 mês.").max(36, "Máximo de 36 meses.").optional(),
  resetFromNow: z.boolean().optional(),
  status: z.enum(LICENSE_STATUS_VALUES).optional(),
  extendDays: z.number().int().min(1).max(1095).optional(),
  expiresAt: z.string().regex(isoDateRegex, "Data de validade inválida (AAAA-MM-DD).").optional(),
  maxCompanies: z.number().int().min(1).max(5000).optional(),
  maxUsers: z.number().int().min(1).max(1000).optional(),
  priceMinor: z.number().int().nonnegative().optional(),
  ownerEmail: z.string().trim().email("E-mail titular inválido.").optional().or(z.literal("")),
  notes: z.string().trim().max(1000).optional(),
  workspaceInfo: z
    .object({
      name: z.string().trim().min(2, "Nome deve ter pelo menos 2 caracteres.").max(160).optional(),
      commercialName: z.string().trim().max(160).optional(),
      nif: z.string().trim().max(40).optional(),
      producerNif: z
        .string()
        .trim()
        .max(40)
        .refine(
          (v) => v === "" || validateAngolanNif(v).valid,
          "NIF do produtor inválido (10 dígitos começando por 5 ou deixe em branco)."
        )
        .optional(),
      address: z.string().trim().max(240).optional(),
      city: z.string().trim().max(80).optional(),
      province: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(40).optional(),
      contactEmail: z.string().trim().email("E-mail de contacto inválido.").optional().or(z.literal("")),
      notes: z.string().trim().max(2000).optional(),
    })
    .optional(),
});

export const adminUpdateUserSchema = z.object({
  name: z.string().trim().min(2, "Indique o nome completo.").max(120).optional(),
  email: z.string().trim().email("Indique um e-mail válido.").optional(),
  role: z.enum(ROLE_VALUES).optional(),
  isActive: z.boolean().optional(),
});

export const adminResetUserPasswordSchema = z
  .object({
    mode: z.enum(["RESET_LINK", "SET_PASSWORD"]),
    newPassword: z.string().optional(),
    generateStrong: z.boolean().optional().default(false),
    useDefaultYear: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.mode === "SET_PASSWORD" && !data.generateStrong && !data.useDefaultYear) {
      const res = userPasswordSchema.safeParse(data.newPassword ?? "");
      if (!res.success) {
        for (const issue of res.error.issues) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["newPassword"],
            message: issue.message,
          });
        }
      }
    }
  });

export const periodSchema = z
  .object({
    companyId: z.string().uuid("Empresa inválida."),
    name: z.string().trim().min(2, "Indique o nome do período (ex.: Novembro 2026).").max(80),
    startDate: z.string().regex(isoDateRegex, "Data de início inválida (AAAA-MM-DD)."),
    endDate: z.string().regex(isoDateRegex, "Data de fim inválida (AAAA-MM-DD)."),
  })
  .refine((v) => v.startDate <= v.endDate, {
    message: "A data de início deve ser anterior ou igual à data de fim.",
    path: ["endDate"],
  });

export const reopenPeriodSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, "Indique o motivo da reabertura (mínimo 10 caracteres) para registo em auditoria.")
    .max(500),
});

export const accountSchema = z.object({
  companyId: z.string().uuid("Empresa inválida."),
  code: z
    .string()
    .trim()
    .min(1, "Indique o código da conta.")
    .max(24)
    .regex(/^[0-9A-Za-z.\-]+$/, "Código deve conter apenas números, letras, pontos ou hífen."),
  name: z.string().trim().min(2, "Indique a designação da conta.").max(160),
  type: z.enum(ACCOUNT_TYPE_VALUES),
  normalBalance: z.enum(NORMAL_BALANCE_VALUES),
  parentCode: z.string().trim().max(24).optional().nullable(),
  postingPolicy: z.enum(POSTING_POLICY_VALUES).optional().default("UNVALIDATED"),
  postingPolicyValidated: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().default(""),
});

export const updateAccountSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  type: z.enum(ACCOUNT_TYPE_VALUES).optional(),
  normalBalance: z.enum(NORMAL_BALANCE_VALUES).optional(),
  isActive: z.boolean().optional(),
  validationStatus: z.enum(["PENDING_VALIDATION", "VALIDATED"]).optional(),
  postingPolicy: z.enum(POSTING_POLICY_VALUES).optional(),
  postingPolicyValidated: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const journalSchema = z.object({
  companyId: z.string().uuid("Empresa inválida."),
  code: z
    .string()
    .trim()
    .min(1, "Indique o código do diário.")
    .max(16)
    .regex(/^[A-Za-z0-9\-]+$/, "Use apenas letras ou números no código do diário."),
  name: z.string().trim().min(2, "Indique o nome do diário.").max(100),
});

export const documentSchema = z.object({
  companyId: z.string().uuid("Selecione a empresa."),
  periodId: z.string().uuid("Selecione o período contabilístico."),
  docType: z.string().trim().min(2, "Indique o tipo de documento.").max(60),
  docNumber: z.string().trim().min(1, "Indique o número do documento.").max(80),
  docDate: z.string().regex(isoDateRegex, "Data do documento inválida."),
  description: z.string().trim().min(2, "Indique uma descrição clara.").max(300),
  amountMinor: z
    .number()
    .int("O valor interno deve ser inteiro em cêntimos.")
    .nonnegative("O valor não pode ser negativo."),
  status: z.enum(DOCUMENT_STATUS_VALUES).optional().default("TO_PROCESS"),
  assignedToUserId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(2000).optional().default(""),
});

export const updateDocumentSchema = z.object({
  docType: z.string().trim().min(2).max(60).optional(),
  docNumber: z.string().trim().min(1).max(80).optional(),
  docDate: z.string().regex(isoDateRegex).optional(),
  description: z.string().trim().min(2).max(300).optional(),
  amountMinor: z.number().int().nonnegative().optional(),
  status: z.enum(DOCUMENT_STATUS_VALUES).optional(),
  assignedToUserId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(2000).optional(),
  confirmNotDuplicate: z.boolean().optional(),
});

export const taskSchema = z.object({
  companyId: z.string().uuid("Selecione a empresa."),
  periodId: z.string().uuid().optional().nullable(),
  documentId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(2, "Indique o título da tarefa.").max(200),
  description: z.string().trim().max(2000).optional().default(""),
  dueDate: z.string().regex(isoDateRegex, "Prazo inválido.").optional().nullable(),
  status: z.enum(TASK_STATUS_VALUES).optional().default("TODO"),
  priority: z.enum(TASK_PRIORITY_VALUES).optional().default("MEDIUM"),
  assignedToUserId: z.string().uuid().optional().nullable(),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  dueDate: z.string().regex(isoDateRegex).optional().nullable(),
  status: z.enum(TASK_STATUS_VALUES).optional(),
  priority: z.enum(TASK_PRIORITY_VALUES).optional(),
  assignedToUserId: z.string().uuid().optional().nullable(),
});

export const entryLineInputSchema = z
  .object({
    accountId: z.string().uuid("Selecione uma conta válida."),
    description: z.string().trim().min(1, "Descrição da linha obrigatória.").max(300),
    sourceDocumentId: z.string().uuid().optional().nullable(),
    lineDate: z.string().regex(isoDateRegex, "Data da linha inválida.").optional(),
    debitMinor: z.number().int().nonnegative("Débito não pode ser negativo."),
    creditMinor: z.number().int().nonnegative("Crédito não pode ser negativo."),
  })
  .refine(
    (line) =>
      (line.debitMinor > 0 && line.creditMinor === 0) ||
      (line.creditMinor > 0 && line.debitMinor === 0),
    {
      message: "Cada linha deve ter valor positivo em Débito OU em Crédito (nunca ambos ou zero).",
    }
  );

export const createEntrySchema = z.object({
  companyId: z.string().uuid("Selecione a empresa."),
  periodId: z.string().uuid("Selecione o período."),
  journalId: z.string().uuid("Selecione o diário."),
  entryDate: z.string().regex(isoDateRegex, "Data do lançamento inválida."),
  description: z.string().trim().min(2, "Indique a descrição do lançamento.").max(300),
  sourceDocumentId: z.string().uuid().optional().nullable(),
  counterpartyId: z.string().uuid().optional().nullable(),
  lines: z
    .array(entryLineInputSchema)
    .min(2, "Um lançamento em partidas dobradas requer pelo menos 2 linhas."),
});

export const updateEntrySchema = z.object({
  journalId: z.string().uuid().optional(),
  entryDate: z.string().regex(isoDateRegex).optional(),
  description: z.string().trim().min(2).max(300).optional(),
  sourceDocumentId: z.string().uuid().optional().nullable(),
  counterpartyId: z.string().uuid().optional().nullable(),
  lines: z
    .array(entryLineInputSchema)
    .min(2, "Um lançamento requer pelo menos 2 linhas.")
    .optional(),
});

export const reverseEntrySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Indique o motivo do estorno (mínimo 5 caracteres).")
    .max(500),
  reversalDate: z.string().regex(isoDateRegex, "Data do estorno inválida.").optional(),
});

export const entryTemplateSchema = z.object({
  companyId: z.string().uuid("Selecione a empresa."),
  journalId: z.string().uuid("Selecione o diário."),
  name: z.string().trim().min(2, "Nome do modelo obrigatório.").max(120),
  description: z.string().trim().max(300).optional().default(""),
  lines: z
    .array(
      z.object({
        accountId: z.string().uuid(),
        description: z.string().trim().min(1).max(300),
        side: z.enum(["DEBIT", "CREDIT"]),
      })
    )
    .min(2, "Um modelo deve ter pelo menos 2 linhas (débito e crédito)."),
});

export const FIXED_ASSET_DISPOSAL_REASON_VALUES = [
  "SALE",
  "CASUALTY",
  "OBSOLESCENCE",
  "DONATION",
  "OTHER",
] as const;

export const DISPOSAL_PROCEEDS_ACCOUNT_KIND_VALUES = [
  "BANK",
  "CASH",
  "CLIENTS",
] as const;

export const disposeFixedAssetSchema = z
  .object({
    assetId: z.string().uuid("Identificador do activo inválido."),
    disposalDate: z.string().regex(isoDateRegex, "Data do abate inválida (use AAAA-MM-DD)."),
    reason: z.enum(FIXED_ASSET_DISPOSAL_REASON_VALUES, {
      errorMap: () => ({ message: "Selecione um motivo válido para o abate." }),
    }),
    reasonDetail: z.string().trim().max(400).optional().default(""),
    disposalProceedsMinor: z
      .number()
      .int("O valor de venda deve ser um número inteiro em cêntimos.")
      .min(0, "O valor de venda não pode ser negativo.")
      .optional()
      .default(0),
    proceedsAccountKind: z.enum(DISPOSAL_PROCEEDS_ACCOUNT_KIND_VALUES).optional(),
    proceedsAccountId: z.string().uuid().optional().nullable(),
    periodId: z.string().uuid().optional(),
    confirm: z.literal(true, {
      errorMap: () => ({ message: "Confirme explicitamente o abate antes de gravar." }),
    }),
  })
  .superRefine((data, ctx) => {
    if (data.reason === "OTHER" && data.reasonDetail.trim().length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reasonDetail"],
        message: "Quando o motivo é \"Outro\", indique a descrição do motivo (mínimo 3 caracteres).",
      });
    }
  });

export const reverseFixedAssetDisposalSchema = z.object({
  assetId: z.string().uuid("Identificador do activo inválido."),
  reason: z
    .string()
    .trim()
    .min(5, "Indique o motivo da reversão do abate (mínimo 5 caracteres).")
    .max(500),
  reversalDate: z.string().regex(isoDateRegex, "Data do estorno inválida.").optional(),
});

export const reopenPeriodForAssetDeprSchema = z.object({
  assetId: z.string().uuid("Identificador do activo inválido."),
  periodId: z.string().uuid("Identificador do período inválido."),
  reason: z
    .string()
    .trim()
    .min(10, "O motivo da reabertura é obrigatório e deve ter pelo menos 10 caracteres.")
    .max(500),
});

export const publishReopenedAssetDeprSchema = z.object({
  entryId: z.string().uuid("Identificador do lançamento inválido."),
  periodId: z.string().uuid("Identificador do período inválido."),
  reclosePeriod: z.boolean().optional().default(true),
  assetId: z.string().uuid().optional(),
});

export const updateFixedAssetSchema = z.object({
  assetId: z.string().uuid("Identificador do activo inválido."),
  description: z.string().trim().min(2).max(200).optional(),
  caeCode: z.string().trim().max(20).optional(),
  categoryCode: z.string().trim().min(2).max(20).optional(),
  residualValueMinor: z.number().int().min(0).optional(),
  accountingRateBps: z.number().int().min(1).max(10000).optional(),
  assetAccountId: z.string().uuid().optional().nullable(),
  accumDeprAccountId: z.string().uuid().optional().nullable(),
  deprExpenseAccountId: z.string().uuid().optional().nullable(),
});

export const fixedAssetAccountConfigSchema = z.object({
  companyId: z.string().uuid("Empresa inválida."),
  config: z.object({
    tangibleAssetCode: z.string().trim().max(30).optional(),
    intangibleAssetCode: z.string().trim().max(30).optional(),
    tangibleAccumDeprCode: z.string().trim().max(30).optional(),
    intangibleAccumDeprCode: z.string().trim().max(30).optional(),
    tangibleDeprExpenseCode: z.string().trim().max(30).optional(),
    intangibleDeprExpenseCode: z.string().trim().max(30).optional(),
    cashAccountCode: z.string().trim().max(30).optional(),
    bankAccountCode: z.string().trim().max(30).optional(),
    clientsAccountCode: z.string().trim().max(30).optional(),
    disposalGainTangibleCode: z.string().trim().max(30).optional(),
    disposalGainIntangibleCode: z.string().trim().max(30).optional(),
    disposalLossSaleTangibleCode: z.string().trim().max(30).optional(),
    disposalLossSaleIntangibleCode: z.string().trim().max(30).optional(),
    disposalLossWriteOffCode: z.string().trim().max(30).optional(),
    disposalLossCasualtyCode: z.string().trim().max(30).optional(),
    disposalGainCasualtyCode: z.string().trim().max(30).optional(),
  }),
});
