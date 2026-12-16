"use client";

export const ACTIVE_COMPANY_EVENT = "somaqui:company-changed";
export const COMPANIES_CHANGED_EVENT = "somaqui:companies-changed";
export const LEGACY_COMPANY_STORAGE_KEY = "somaqui:selectedCompanyId";

export function workspaceCompanyStorageKey(workspaceId: string): string {
  return `somaqui:selectedCompanyId:${workspaceId}`;
}

export function getStoredCompanyId(workspaceId?: string): string {
  if (typeof window === "undefined") return "";
  try {
    if (workspaceId) {
      const scoped = window.localStorage.getItem(workspaceCompanyStorageKey(workspaceId));
      if (scoped) return scoped;
    }
    return window.localStorage.getItem(LEGACY_COMPANY_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setStoredCompanyId(workspaceId: string, companyId: string): void {
  if (typeof window === "undefined") return;
  try {
    if (companyId) {
      window.localStorage.setItem(workspaceCompanyStorageKey(workspaceId), companyId);
      window.localStorage.setItem(LEGACY_COMPANY_STORAGE_KEY, companyId);
    } else {
      window.localStorage.removeItem(workspaceCompanyStorageKey(workspaceId));
      window.localStorage.removeItem(LEGACY_COMPANY_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Limpa estado de selecção de empresa e contas recentes ao terminar sessão ou mudar de escritório,
 * evitando qualquer resíduo de outro tenant no mesmo navegador.
 */
export function clearTenantClientStorage(): void {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (
        k &&
        (k.startsWith("somaqui:selectedCompanyId") || k.startsWith("somaqui:recentAccounts:"))
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

export function notifyCompanyChanged(companyId: string, workspaceId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(ACTIVE_COMPANY_EVENT, { detail: { companyId, workspaceId } })
  );
}

export function notifyCompaniesChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COMPANIES_CHANGED_EVENT));
}
