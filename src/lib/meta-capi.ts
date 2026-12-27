import crypto from "crypto";
import { getPricingPlanById, type PricingPlanId } from "@/lib/pricing-catalog";

/**
 * Meta Conversions API (server-side events).
 *
 * Completely inert unless META_PIXEL_ID and META_CAPI_ACCESS_TOKEN are both set:
 * no network calls, no logs, no errors. Every exported sender resolves (never
 * rejects) so callers can await it without try/catch, and it gives up after a
 * short timeout so it can't hold a request or webhook open.
 */

const GRAPH_API_VERSION = "v21.0";
const DEFAULT_TIMEOUT_MS = 2000;

export type MetaActionSource = "website" | "system_generated";

export type MetaUserInput = {
  email?: string | null;
  externalId?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  ip?: string | null;
  userAgent?: string | null;
};

export type MetaEventInput = {
  eventName: string;
  eventId: string;
  eventTime?: number; // unix seconds
  eventSourceUrl?: string | null;
  actionSource?: MetaActionSource;
  user: MetaUserInput;
  customData?: { value?: number; currency?: string; [key: string]: unknown };
};

export type MetaSendResult = { ok: boolean; skipped?: boolean; status?: number };

type MetaEnv = { pixelId: string; accessToken: string; testEventCode: string | null };

export function getMetaCapiConfig(env: NodeJS.ProcessEnv = process.env): MetaEnv | null {
  const pixelId = `${env.META_PIXEL_ID || ""}`.trim();
  const accessToken = `${env.META_CAPI_ACCESS_TOKEN || ""}`.trim();
  if (!pixelId || !accessToken) return null;
  const testEventCode = `${env.META_TEST_EVENT_CODE || ""}`.trim() || null;
  return { pixelId, accessToken, testEventCode };
}

export function isMetaCapiConfigured() {
  return getMetaCapiConfig() !== null;
}

/** SHA-256 hex of the lowercase-trimmed value, or undefined when empty. */
export function sha256Normalized(value?: string | null) {
  const normalized = `${value ?? ""}`.trim().toLowerCase();
  if (!normalized) return undefined;
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function clean(value?: string | null) {
  const trimmed = `${value ?? ""}`.trim();
  return trimmed || undefined;
}

function cleanIp(value?: string | null) {
  const ip = clean(value);
  if (!ip || ip === "0.0.0.0" || ip === "unknown") return undefined;
  return ip;
}

export function buildMetaEventPayload(input: MetaEventInput, testEventCode: string | null = null) {
  const userData: Record<string, string | string[]> = {};
  const em = sha256Normalized(input.user.email);
  const externalId = sha256Normalized(input.user.externalId);
  const fbp = clean(input.user.fbp);
  const fbc = clean(input.user.fbc);
  const ip = cleanIp(input.user.ip);
  const ua = clean(input.user.userAgent);
  if (em) userData.em = [em];
  if (externalId) userData.external_id = [externalId];
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;
  if (ip) userData.client_ip_address = ip;
  if (ua) userData.client_user_agent = ua;

  const event: Record<string, unknown> = {
    event_name: input.eventName,
    event_time: input.eventTime ?? Math.floor(Date.now() / 1000),
    event_id: input.eventId,
    action_source: input.actionSource ?? "website",
    user_data: userData,
  };
  const sourceUrl = clean(input.eventSourceUrl);
  if (sourceUrl) event.event_source_url = sourceUrl;
  if (input.customData && Object.keys(input.customData).length > 0) {
    event.custom_data = input.customData;
  }

  return {
    data: [event],
    ...(testEventCode ? { test_event_code: testEventCode } : {}),
  };
}

export async function sendMetaEvent(
  input: MetaEventInput,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<MetaSendResult> {
  const config = getMetaCapiConfig(opts.env);
  if (!config) return { ok: false, skipped: true };
  if (!input.eventName || !input.eventId) return { ok: false, skipped: true };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const payload = buildMetaEventPayload(input, config.testEventCode);
    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(config.pixelId)}/events`;
    // Token goes in the body, not the URL, so it never lands in request logs.
    const res = await (opts.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, access_token: config.accessToken }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`[meta-capi] ${input.eventName} rejected with HTTP ${res.status}`);
    }
    return { ok: res.ok, status: res.status };
  } catch (error) {
    console.warn(`[meta-capi] ${input.eventName} not sent:`, error instanceof Error ? error.name : "error");
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

// ── Request helpers ──────────────────────────────────────────────────────────

export function readCookie(cookieHeader: string | null | undefined, name: string) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      const raw = part.slice(index + 1).trim();
      try {
        return decodeURIComponent(raw) || null;
      } catch {
        return raw || null;
      }
    }
  }
  return null;
}

/** Browser identifiers Meta uses for matching, read from an incoming request. */
export function getMetaRequestContext(request: Request) {
  const cookieHeader = request.headers.get("cookie");
  const forwarded = request.headers.get("x-forwarded-for");
  const ip =
    (forwarded ? forwarded.split(",")[0].trim() : null) ||
    request.headers.get("x-nf-client-connection-ip") ||
    request.headers.get("x-real-ip") ||
    null;
  return {
    fbp: readCookie(cookieHeader, "_fbp"),
    fbc: readCookie(cookieHeader, "_fbc"),
    ip: cleanIp(ip) ?? null,
    userAgent: clean(request.headers.get("user-agent"))?.slice(0, 500) ?? null,
  };
}

// ── Purchase value ───────────────────────────────────────────────────────────

/** Purchase value in dollars: Stripe's amount_total when known, else the list price. */
export function getMetaPurchaseValue(input: {
  amountTotalCents?: number | null;
  planId?: string | null;
  billing?: string | null;
}) {
  if (typeof input.amountTotalCents === "number" && input.amountTotalCents > 0) {
    return Math.round(input.amountTotalCents) / 100;
  }
  const plan = getPricingPlanById((input.planId || "search").toLowerCase() as PricingPlanId)
    ?? getPricingPlanById("search");
  if (!plan) return 0;
  return (input.billing === "annual" ? plan.annualPriceCents : plan.priceCents) / 100;
}
