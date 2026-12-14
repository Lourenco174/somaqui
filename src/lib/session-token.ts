import crypto from "crypto";
import { getSessionSigningSecret, type EnvLike } from "./env";

export const SESSION_COOKIE_NAME = "somaqui_session";
export const SESSION_TTL_DAYS = 14;
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

export interface SignedSessionPayload {
  v: 1;
  sid: string;
  uid: string;
  email: string;
  wsId: string;
  exp: number;
  demo: boolean;
}

export type TokenVerifyResult =
  | { ok: true; payload: SignedSessionPayload }
  | { ok: false; reason: "missing" | "invalid" | "expired" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function computeSignature(signingInput: string, secret: string): Buffer {
  return crypto.createHmac("sha256", secret).update(signingInput).digest();
}

export function signSessionToken(
  payload: SignedSessionPayload,
  env: EnvLike = process.env
): string {
  const secret = getSessionSigningSecret(env);
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const signingInput = `v1.${encodedPayload}`;
  const sig = computeSignature(signingInput, secret).toString("base64url");
  return `${signingInput}.${sig}`;
}

export function verifySignedSessionToken(
  rawToken: string | null | undefined,
  options?: { nowMs?: number; env?: EnvLike }
): TokenVerifyResult {
  if (!rawToken || typeof rawToken !== "string") {
    return { ok: false, reason: "missing" };
  }

  const parts = rawToken.split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) {
    return { ok: false, reason: "invalid" };
  }

  const [version, encodedPayload, encodedSig] = parts;
  const secret = getSessionSigningSecret(options?.env ?? process.env);
  const expectedSig = computeSignature(`${version}.${encodedPayload}`, secret);

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(encodedSig, "base64url");
  } catch {
    return { ok: false, reason: "invalid" };
  }

  if (providedSig.length !== expectedSig.length) {
    return { ok: false, reason: "invalid" };
  }
  if (!crypto.timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, reason: "invalid" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf-8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, reason: "invalid" };
  }

  const p = parsed as Partial<SignedSessionPayload>;
  if (
    p.v !== 1 ||
    typeof p.sid !== "string" ||
    !UUID_RE.test(p.sid) ||
    typeof p.uid !== "string" ||
    !UUID_RE.test(p.uid) ||
    typeof p.wsId !== "string" ||
    !UUID_RE.test(p.wsId) ||
    typeof p.email !== "string" ||
    p.email.length < 3 ||
    typeof p.exp !== "number" ||
    !Number.isFinite(p.exp) ||
    typeof p.demo !== "boolean"
  ) {
    return { ok: false, reason: "invalid" };
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (p.exp <= nowMs) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, payload: p as SignedSessionPayload };
}

export function hashSessionToken(token: string, env: EnvLike = process.env): string {
  const secret = getSessionSigningSecret(env);
  return crypto.createHmac("sha256", secret).update(token).digest("hex");
}
