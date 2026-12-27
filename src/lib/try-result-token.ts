import crypto from "node:crypto";
import { normalizeTryResult, type TryResult, type TryTool, TRY_TOOLS } from "@/lib/try-tools";

/**
 * Signed, short-lived token for a /try result so the lead route can email the
 * exact result we generated, never text a client made up. HMAC-SHA256 with APP_SECRET.
 */

const MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2h: long enough to read the result and type an email

function getSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = env.APP_SECRET?.trim();
  if (secret) return secret;
  return env.NODE_ENV === "production" ? null : "local-dev-secret";
}

function sign(payload: string, secret: string) {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createTryResultToken(
  tool: TryTool,
  result: TryResult,
  opts: { now?: number; env?: NodeJS.ProcessEnv } = {},
): string | null {
  const secret = getSecret(opts.env);
  if (!secret) return null;
  const payload = Buffer.from(JSON.stringify({ t: tool, r: result, iat: opts.now ?? Date.now() })).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyTryResultToken(
  token: unknown,
  opts: { now?: number; env?: NodeJS.ProcessEnv } = {},
): { tool: TryTool; result: TryResult } | null {
  if (typeof token !== "string" || token.length > 12_000) return null;
  const secret = getSecret(opts.env);
  if (!secret) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { t?: unknown; r?: unknown; iat?: unknown };
    if (typeof parsed.iat !== "number" || (opts.now ?? Date.now()) - parsed.iat > MAX_AGE_MS) return null;
    if (!TRY_TOOLS.includes(parsed.t as TryTool)) return null;
    const tool = parsed.t as TryTool;
    const result = normalizeTryResult(tool, parsed.r);
    return result ? { tool, result } : null;
  } catch {
    return null;
  }
}
