import { metric } from "@vercel/functions";

/**
 * Emissão segura de métricas customizadas na Vercel (no-op fora da Vercel).
 * Mantém cardinalidade baixa (apenas nomes estáveis e tags limitadas, sem IDs ou PII).
 */
export function recordMetric(
  name: string,
  value: number,
  tags?: Record<string, string>
): void {
  try {
    metric(name, value, tags);
  } catch {
    // Nunca interrompe o fluxo de negócio
  }
}
