/**
 * First-party marketing attribution.
 *
 * A small JSON cookie (`zari_attr`, 90 days) holds the first touch and the last
 * campaign touch. It is written in the browser on landing (AttributionCapture),
 * read by the signup routes, copied onto the user (UserAttribution) and into
 * Stripe checkout metadata so revenue can be traced back to a source.
 *
 * Pure functions only: safe to import from client and server code. Every value is
 * treated as untrusted input: strings are stripped of control characters and
 * length-capped, unknown keys are dropped, and the serialized cookie is size-capped.
 */

export const ATTRIBUTION_COOKIE = "zari_attr";
export const ATTRIBUTION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
/** Encoded cookie budget. Browsers allow ~4KB per cookie; we stay well under it. */
export const ATTRIBUTION_MAX_COOKIE_BYTES = 1800;

export type AttributionTouch = {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  fbclid?: string;
  /** Landing path without query string, e.g. /try/interview-score */
  landing?: string;
  /** Internal `from` param, e.g. try-interview-score */
  from?: string;
  /** External referrer as origin + path, no query string */
  referrer?: string;
  /** ISO timestamp of the touch */
  at?: string;
};

export type Attribution = {
  first: AttributionTouch;
  last: AttributionTouch;
};

const FIELD_LIMITS: Record<keyof AttributionTouch, number> = {
  source: 100,
  medium: 100,
  campaign: 150,
  content: 150,
  fbclid: 255,
  landing: 200,
  from: 60,
  referrer: 200,
  at: 30,
};

const TOUCH_KEYS = Object.keys(FIELD_LIMITS) as Array<keyof AttributionTouch>;

/** Hosts that count as "us": a referrer from these is internal navigation, not a source. */
export const OWN_HOST_SUFFIXES = ["zaricoach.com", "localhost", "127.0.0.1", "netlify.app"];

export function cleanValue(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>"]/g, "").trim().slice(0, max);
  return cleaned || undefined;
}

function cleanSlug(value: unknown, max: number): string | undefined {
  const cleaned = cleanValue(value, max);
  if (!cleaned) return undefined;
  const slug = cleaned.toLowerCase().replace(/[^a-z0-9_.-]/g, "");
  return slug || undefined;
}

export function sanitizeTouch(raw: unknown): AttributionTouch | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const touch: AttributionTouch = {};
  for (const key of TOUCH_KEYS) {
    const value = key === "from" ? cleanSlug(input[key], FIELD_LIMITS[key]) : cleanValue(input[key], FIELD_LIMITS[key]);
    if (value) touch[key] = value;
  }
  return Object.keys(touch).length > 0 ? touch : null;
}

export function sanitizeAttribution(raw: unknown): Attribution | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const first = sanitizeTouch(input.first);
  const last = sanitizeTouch(input.last);
  if (!first && !last) return null;
  return { first: first ?? last!, last: last ?? first! };
}

/** Parses the raw (possibly URI-encoded) cookie value. Returns null on anything unexpected. */
export function parseAttributionCookie(raw: string | null | undefined): Attribution | null {
  if (!raw || raw.length > 8000) return null;
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return null;
  }
  try {
    return sanitizeAttribution(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Serializes to a URI-encoded cookie value under the size cap. If too large, it
 * drops the least useful fields first instead of writing a broken cookie.
 */
export function serializeAttribution(attr: Attribution, maxBytes = ATTRIBUTION_MAX_COOKIE_BYTES): string | null {
  const clean = sanitizeAttribution(attr);
  if (!clean) return null;
  const dropOrder: Array<keyof AttributionTouch> = ["referrer", "content", "landing", "fbclid", "campaign", "medium"];
  const candidate: Attribution = { first: { ...clean.first }, last: { ...clean.last } };
  let encoded = encodeURIComponent(JSON.stringify(candidate));
  for (const key of dropOrder) {
    if (encoded.length <= maxBytes) break;
    delete candidate.first[key];
    delete candidate.last[key];
    encoded = encodeURIComponent(JSON.stringify(candidate));
  }
  return encoded.length <= maxBytes ? encoded : null;
}

export function hostFromUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function isOwnHost(host: string | null | undefined, extraHosts: string[] = []): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return [...OWN_HOST_SUFFIXES, ...extraHosts].some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

/**
 * Builds a touch from the current page URL and document.referrer. Returns null when
 * the visit carries no signal (no utm, fbclid, from, or external referrer).
 */
export function touchFromLocation(input: {
  href: string;
  referrer?: string | null;
  now?: Date;
  ownHosts?: string[];
}): AttributionTouch | null {
  let url: URL;
  try {
    url = new URL(input.href);
  } catch {
    return null;
  }
  const params = url.searchParams;
  const refHost = hostFromUrl(input.referrer);
  let referrer: string | undefined;
  if (input.referrer && refHost && !isOwnHost(refHost, [url.hostname, ...(input.ownHosts ?? [])])) {
    try {
      const ref = new URL(input.referrer);
      referrer = `${ref.origin}${ref.pathname === "/" ? "" : ref.pathname}`;
    } catch {
      referrer = undefined;
    }
  }

  const touch = sanitizeTouch({
    source: params.get("utm_source"),
    medium: params.get("utm_medium"),
    campaign: params.get("utm_campaign"),
    content: params.get("utm_content"),
    fbclid: params.get("fbclid"),
    from: params.get("from"),
    referrer,
  });
  if (!touch) return null;
  touch.landing = cleanValue(url.pathname, FIELD_LIMITS.landing);
  touch.at = (input.now ?? new Date()).toISOString();
  return touch;
}

function isCampaignTouch(touch: AttributionTouch) {
  return Boolean(touch.source || touch.medium || touch.campaign || touch.fbclid || touch.referrer);
}

/**
 * Merges a new touch into the stored attribution.
 * - No stored value: first = last = touch.
 * - New campaign signal (utm, fbclid, external referrer): replaces last; first is kept.
 * - Only an internal `from` param: annotates last with it (keeps the campaign that brought them).
 */
export function mergeAttribution(existing: Attribution | null, touch: AttributionTouch | null): Attribution | null {
  if (!touch) return existing;
  if (!existing) return { first: touch, last: touch };
  if (isCampaignTouch(touch)) return { first: existing.first, last: touch };
  if (touch.from && touch.from !== existing.last.from) {
    return { first: existing.first, last: { ...existing.last, from: touch.from } };
  }
  return existing;
}

/**
 * One grouping key per touch, used everywhere (users, visitors, events) so the
 * pipeline dashboard lines up: utm_source > fbclid (facebook) > from > referrer domain > direct.
 */
export function deriveSourceKey(input: {
  source?: string | null;
  fbclid?: string | boolean | null;
  from?: string | null;
  referrer?: string | null;
  ownHosts?: string[];
} | null | undefined): string {
  if (!input) return "direct";
  const utm = cleanSlug(input.source, 60);
  if (utm) return utm;
  if (input.fbclid) return "facebook";
  const from = cleanSlug(input.from, 60);
  if (from) return from;
  const host = input.referrer ? hostFromUrl(input.referrer.includes("://") ? input.referrer : `https://${input.referrer}`) : null;
  if (host && !isOwnHost(host, input.ownHosts)) return host;
  return "direct";
}

export function attributionSourceKey(attr: Attribution | null | undefined): string {
  if (!attr) return "direct";
  const first = deriveSourceKey(attr.first);
  return first !== "direct" ? first : deriveSourceKey(attr.last);
}

/** Flat Stripe metadata (values ≤ 500 chars, few keys) so paid revenue is attributable. */
export function attributionToStripeMetadata(attr: Attribution | null | undefined, sourceKey?: string | null): Record<string, string> {
  const meta: Record<string, string> = {};
  const key = sourceKey || (attr ? attributionSourceKey(attr) : null);
  if (key) meta.attr_source = key.slice(0, 100);
  if (!attr) return meta;
  const put = (prefix: string, touch: AttributionTouch) => {
    for (const field of ["source", "medium", "campaign", "content", "from", "landing", "referrer"] as const) {
      const value = touch[field];
      if (value) meta[`${prefix}_${field}`] = value.slice(0, 500);
    }
    if (touch.fbclid) meta[`${prefix}_fbclid`] = "1";
  };
  put("attr_first", attr.first);
  put("attr_last", attr.last);
  return meta;
}

/** Reads the attribution cookie from a raw Cookie header. */
export function readAttributionFromCookieHeader(cookieHeader: string | null | undefined): Attribution | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === ATTRIBUTION_COOKIE) {
      return parseAttributionCookie(part.slice(idx + 1).trim());
    }
  }
  return null;
}
