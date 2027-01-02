import type { LicensePlan } from "./validation";

export function clampLicenseMonths(months?: number | null): number {
  if (typeof months !== "number" || !Number.isFinite(months)) return 1;
  return Math.max(1, Math.min(36, Math.trunc(months)));
}

/**
 * Etiqueta curta do plano de licença para cartões, badges e histórico.
 * Ex.: "Teste 7 Dias", "Mensal (1 mês)", "Mensal (3 meses)", "Anual (12 meses)".
 */
export function formatLicensePlanLabel(
  planType: LicensePlan | string,
  months?: number | null
): string {
  if (planType === "TRIAL_7D") return "Teste 7 Dias";
  if (planType === "ANNUAL") return "Anual (12 meses)";
  if (planType === "MONTHLY") {
    const m = clampLicenseMonths(months ?? 1);
    return m === 1 ? "Mensal (1 mês)" : `Mensal (${m} meses)`;
  }
  return String(planType);
}

/**
 * Descrição clara do tipo de licença para mensagens WhatsApp enviadas ao cliente.
 * Indica sempre explicitamente: 7 dias, número de meses (1, 2, 3...) ou Anual.
 */
export function formatWhatsAppLicenseType(
  planType: LicensePlan | string,
  months?: number | null
): string {
  if (planType === "TRIAL_7D") return "Teste 7 Dias (7 dias gratuitos)";
  if (planType === "ANNUAL") return "Anual (12 meses / 365 dias)";
  if (planType === "MONTHLY") {
    const m = clampLicenseMonths(months ?? 1);
    return m === 1
      ? "Mensal — 1 mês (30 dias)"
      : `Mensal — ${m} meses (${m * 30} dias)`;
  }
  return String(planType);
}

/**
 * Normaliza telefone angolano/internacional para URL `wa.me/<digits>`.
 */
export function normalizeWhatsAppPhone(phone?: string | null): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 9 && digits.startsWith("9")) {
    return `244${digits}`;
  }
  return digits;
}

export function buildWhatsAppHref(message: string, phone?: string | null): string {
  const digits = normalizeWhatsAppPhone(phone);
  const base = digits ? `https://wa.me/${digits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(message)}`;
}

export function buildAdminActivationWhatsAppText(params: {
  recipientName?: string;
  workspaceName?: string;
  email?: string;
  planType?: LicensePlan | string;
  durationMonths?: number | null;
  expiresAtLabel?: string;
  activationUrl?: string;
  defaultPassword?: string;
  loginUrl?: string;
}): string {
  const greeting = params.recipientName?.trim()
    ? `Olá ${params.recipientName.trim()}!`
    : "Olá!";
  const scope = params.workspaceName?.trim()
    ? ` O seu acesso ao Somaqui (${params.workspaceName.trim()}) está pronto.`
    : " O seu acesso ao Somaqui está pronto.";

  const details: string[] = [];
  if (params.planType) {
    details.push(`• Tipo de licença: ${formatWhatsAppLicenseType(params.planType, params.durationMonths)}`);
  }
  if (params.expiresAtLabel) {
    details.push(`• Validade até: ${params.expiresAtLabel}`);
  }
  if (params.email?.trim()) {
    details.push(`• E-mail de acesso: ${params.email.trim()}`);
  }
  if (params.defaultPassword?.trim()) {
    details.push(`• Senha inicial: ${params.defaultPassword.trim()} (pode alterar após entrar)`);
  }

  const detailsBlock = details.length > 0 ? `\n\n${details.join("\n")}` : "";

  if (params.defaultPassword?.trim()) {
    const targetUrl = params.loginUrl ?? params.activationUrl ?? "";
    return `${greeting}${scope}${detailsBlock}\n\nEntre directamente em:\n${targetUrl}`;
  }

  return `${greeting}${scope}${detailsBlock}\n\nClique neste link único (válido por 72h) para definir a sua palavra-passe e entrar:\n${params.activationUrl ?? ""}`;
}

export function buildAdminLicenseUpdatedWhatsAppText(params: {
  workspaceName: string;
  planType: LicensePlan | string;
  durationMonths?: number | null;
  expiresAtLabel?: string;
  loginUrl?: string;
}): string {
  const licenseDesc = formatWhatsAppLicenseType(params.planType, params.durationMonths);
  const lines = [
    `Olá! A licença de ${params.workspaceName} no Somaqui foi actualizada.`,
    "",
    `• Tipo de licença: ${licenseDesc}`,
  ];
  if (params.expiresAtLabel) {
    lines.push(`• Validade até: ${params.expiresAtLabel}`);
  }
  if (params.loginUrl) {
    lines.push(`• Aceder: ${params.loginUrl}`);
  }
  return lines.join("\n");
}

export function buildAdminPasswordResetWhatsAppText(params: {
  userName?: string;
  workspaceName?: string;
  email: string;
  mode: "RESET_LINK" | "SET_PASSWORD";
  resetUrl?: string;
  temporaryPassword?: string;
  loginUrl?: string;
}): string {
  const greeting = params.userName?.trim() ? `Olá ${params.userName.trim()}!` : "Olá!";
  const wsPart = params.workspaceName?.trim() ? ` (${params.workspaceName.trim()})` : "";

  if (params.mode === "SET_PASSWORD" && params.temporaryPassword) {
    const lines = [
      `${greeting} A palavra-passe da sua conta Somaqui${wsPart} foi reposta pelo administrador.`,
      "",
      `• E-mail: ${params.email}`,
      `• Nova palavra-passe temporária: ${params.temporaryPassword}`,
    ];
    if (params.loginUrl) lines.push(`• Entrar: ${params.loginUrl}`);
    lines.push("", "Recomendamos alterar a palavra-passe após iniciar sessão.");
    return lines.join("\n");
  }

  return `${greeting} Foi gerado um link de reposição de palavra-passe para a sua conta Somaqui${wsPart} (${params.email}).\n\nClique neste link único (válido por 24h) para definir a sua nova palavra-passe:\n${params.resetUrl ?? ""}`;
}
