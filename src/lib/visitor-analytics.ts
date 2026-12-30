/**
 * First-party visitor analytics: pure helpers shared by the browser tracker
 * (src/lib/track-client.ts), the /api/track route and the coach-admin reports.
 *
 * No DOM, no Prisma, no Node APIs here, so everything is unit-testable and the
 * browser bundle stays tiny. Nothing in this file ever looks at what a visitor
 * typed: forms report field names, counts and buckets only.
 */

// ─── Sessions ────────────────────────────────────────────────────────────────

/** A session ends after 30 minutes without a hit, or when a new campaign arrives. */
export const SESSION_IDLE_MS = 30 * 60 * 1000;

export type StoredSession = {
  /** Session id (UUID, generated in the browser, used as the DB primary key). */
  id: string;
  /** Last hit, epoch ms. */
  last: number;
  /** Campaign key the session started with (see campaignKey). */
  ck?: string | null;
  /** True once the server confirmed it stored the session row. */
  ok?: boolean;
};

/**
 * Decides whether the stored session continues or a new one starts.
 * - nothing stored / unreadable  -> new
 * - idle for more than 30 min    -> new
 * - a different campaign arrives -> new (each ad click is its own session)
 * - otherwise                    -> resume
 */
export function resolveSession(
  stored: StoredSession | null | undefined,
  now: number,
  incomingCampaignKey: string | null,
  idleMs = SESSION_IDLE_MS,
): "new" | "resume" {
  if (!stored || typeof stored.id !== "string" || !stored.id || typeof stored.last !== "number") return "new";
  // Never resume a session the server has not confirmed: its row may not exist.
  if (stored.ok === false) return "new";
  if (!Number.isFinite(stored.last) || now - stored.last > idleMs || stored.last - now > idleMs) return "new";
  if (incomingCampaignKey && incomingCampaignKey !== (stored.ck ?? null)) return "new";
  return "resume";
}

export function parseStoredSession(raw: string | null | undefined): StoredSession | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!value || typeof value !== "object") return null;
    if (typeof value.id !== "string" || !isUuid(value.id)) return null;
    if (typeof value.last !== "number") return null;
    return { id: value.id, last: value.last, ck: typeof value.ck === "string" ? value.ck : null, ok: value.ok === true };
  } catch {
    return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

// ─── Campaign / UTM parsing ──────────────────────────────────────────────────

export type CampaignParams = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  hasFbclid: boolean;
  /** Meta placement, e.g. Facebook_Mobile_Feed / Instagram_Stories. */
  placement: string | null;
  /** Meta site source: fb | ig | msg | an. */
  siteSource: string | null;
};

/** Strips control chars and markup, caps length, treats unfilled {{macros}} as empty. */
export function cleanTrackString(value: string | null | undefined, max = 150): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>"]/g, "").trim().slice(0, max);
  // Unfilled Meta macros ("{{placement}}") mean "not passed".
  if (!cleaned || /^\{\{.*\}\}$/.test(cleaned)) return null;
  return cleaned;
}

const META_SITE_SOURCES: Record<string, string> = {
  fb: "fb", facebook: "fb", ig: "ig", instagram: "ig", msg: "msg", messenger: "msg", an: "an", audience_network: "an",
};

/** Placement values Meta fills into {{placement}}. */
const PLACEMENT_RE = /^(facebook|instagram|messenger|audience_network|an|fb|ig|threads|whatsapp)[_ -]/i;

/**
 * Reads UTMs plus Meta's dynamic params from a URL. Supports either explicit
 * params (placement=, site_source_name=, utm_placement=) or the common setup of
 * utm_term={{placement}} / utm_source={{site_source_name}}.
 */
export function parseCampaignParams(href: string): CampaignParams {
  let params: URLSearchParams;
  try {
    params = new URL(href, "https://x.invalid").searchParams;
  } catch {
    params = new URLSearchParams();
  }
  const get = (k: string) => cleanTrackString(params.get(k));
  const source = get("utm_source");
  const term = get("utm_term");
  let placement = get("placement") || get("utm_placement") || get("fb_placement");
  if (!placement && term && PLACEMENT_RE.test(term)) placement = term;
  const rawSite = (get("site_source_name") || get("site_source") || get("utm_site") || "").toLowerCase();
  let siteSource: string | null = META_SITE_SOURCES[rawSite] ?? null;
  // utm_source={{site_source_name}} fills in fb | ig | msg | an.
  if (!siteSource && source && ["fb", "ig", "msg", "an"].includes(source.toLowerCase())) siteSource = source.toLowerCase();
  if (!siteSource && placement) {
    const p = placement.toLowerCase();
    siteSource = p.startsWith("instagram") || p.startsWith("ig") ? "ig" : p.startsWith("messenger") ? "msg" : p.startsWith("audience") || p.startsWith("an") ? "an" : p.startsWith("facebook") || p.startsWith("fb") ? "fb" : null;
  }
  return {
    source,
    medium: get("utm_medium"),
    campaign: get("utm_campaign"),
    content: get("utm_content"),
    term,
    hasFbclid: Boolean(params.get("fbclid")),
    placement,
    siteSource,
  };
}

/** Key that starts a new session when it changes. Null when the URL carries no campaign. */
export function campaignKey(p: Pick<CampaignParams, "source" | "campaign" | "content">): string | null {
  if (!p.source && !p.campaign && !p.content) return null;
  return [p.source, p.campaign, p.content].map((v) => (v ?? "").toLowerCase()).join("|");
}

const META_SOURCES = new Set(["facebook", "fb", "ig", "instagram", "meta", "msg", "messenger", "an", "audience_network"]);
/** True for sessions that came from a Meta (Facebook/Instagram) ad or post. */
export function isMetaTraffic(s: { utmSource?: string | null; hasFbclid?: boolean | null; siteSource?: string | null }): boolean {
  if (s.hasFbclid) return true;
  if (s.siteSource) return true;
  return META_SOURCES.has(`${s.utmSource ?? ""}`.trim().toLowerCase());
}

/** Path without query/hash, normalised (no trailing slash except root). */
export function pathOf(page: string | null | undefined): string {
  if (!page) return "/";
  const raw = page.split(/[?#]/)[0] || "/";
  const p = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  return (p || "/").slice(0, 300);
}

// ─── Event privacy + buckets ─────────────────────────────────────────────────

/** Event types the browser may send. Anything else is dropped server-side. */
export const CLIENT_EVENT_TYPES = new Set([
  "click", "scroll", "section_view", "field_focus", "field_input", "field_error", "form_submit",
  "rage_click", "dead_click", "js_error", "copy",
  "try_question", "try_submit", "try_result", "try_error",
  "lead_submit", "lead_success", "lead_error",
  "signup_step", "signup_submit", "signup_success", "signup_error",
  "paywall_view", "checkout_click", "checkout_error",
  // legacy (old cached tracker bundles)
  "form_start",
]);

const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const LONG_DIGITS_RE = /\d{6,}/g;

/** Masks anything that looks like an email or a long number (phone, card, id). */
export function maskPii(text: string): string {
  return text.replace(EMAIL_RE, "[email]").replace(LONG_DIGITS_RE, "[num]");
}

/**
 * Validates one event's data blob: flat object, ≤ 12 keys, short safe keys,
 * strings masked + capped, finite numbers, booleans. Everything else dropped.
 */
export function sanitizeEventData(raw: unknown): Record<string, string | number | boolean> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string | number | boolean> = {};
  let n = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= 12) break;
    if (!/^[a-zA-Z_]{1,20}$/.test(key)) continue;
    if (typeof value === "string") {
      const v = maskPii(value.replace(/[\u0000-\u001f\u007f]/g, " ").trim()).slice(0, 200);
      if (!v) continue;
      out[key] = v;
    } else if (typeof value === "number") {
      if (!Number.isFinite(value)) continue;
      out[key] = Math.round(value * 1000) / 1000;
    } else if (typeof value === "boolean") {
      out[key] = value;
    } else {
      continue;
    }
    n++;
  }
  return n > 0 ? out : null;
}

/** Characters typed, as a bucket. The text itself is never sent. */
export function charsBucket(length: number): string {
  if (!Number.isFinite(length) || length <= 0) return "0";
  if (length < 50) return "1-49";
  if (length < 150) return "50-149";
  if (length < 400) return "150-399";
  if (length < 1000) return "400-999";
  return "1000+";
}

export const CHARS_BUCKETS = ["0", "1-49", "50-149", "150-399", "400-999", "1000+"] as const;

/** Interview score (0-10) as a bucket. */
export function scoreBucket(score: unknown): string | null {
  const n = Number(score);
  if (!Number.isFinite(n)) return null;
  if (n < 4) return "0-3";
  if (n < 6) return "4-5";
  if (n < 8) return "6-7";
  return "8-10";
}

export const SCORE_BUCKETS = ["0-3", "4-5", "6-7", "8-10"] as const;

/** Scroll depth milestones (percent). 100 fires at ≥ 98% to absorb rounding. */
export const SCROLL_MILESTONES = [25, 50, 75, 100] as const;

export function scrollPercent(scrollY: number, viewportH: number, docH: number): number {
  const total = docH - viewportH;
  if (!(total > 0)) return 100;
  const pct = Math.round((Math.max(0, scrollY) / total) * 100);
  return Math.max(0, Math.min(100, pct >= 98 ? 100 : pct));
}

export function newMilestones(pct: number, seen: Set<number>): number[] {
  const out: number[] = [];
  for (const m of SCROLL_MILESTONES) {
    if (pct >= m && !seen.has(m)) {
      seen.add(m);
      out.push(m);
    }
  }
  return out;
}

// ─── Rage clicks ─────────────────────────────────────────────────────────────

export const RAGE_CLICKS = 3;
export const RAGE_WINDOW_MS = 600;
export const RAGE_RADIUS_PX = 30;

/**
 * Detects 3+ clicks within 600 ms within a 30 px radius of the first click of
 * the burst. Returns the burst size when a rage click completes, else 0. After
 * firing, the burst keeps counting silently until it breaks, so one frustrated
 * flurry is reported once.
 */
export class RageClickDetector {
  private burst: Array<{ t: number; x: number; y: number }> = [];
  private fired = false;

  constructor(
    private readonly minClicks = RAGE_CLICKS,
    private readonly windowMs = RAGE_WINDOW_MS,
    private readonly radius = RAGE_RADIUS_PX,
  ) {}

  click(t: number, x: number, y: number): number {
    const first = this.burst[0];
    const last = this.burst[this.burst.length - 1];
    const sameSpot = first && Math.hypot(x - first.x, y - first.y) <= this.radius;
    const inWindow = last && t - first.t <= this.windowMs;
    if (!first || !sameSpot || !inWindow) {
      this.burst = [{ t, x, y }];
      this.fired = false;
      return 0;
    }
    this.burst.push({ t, x, y });
    if (!this.fired && this.burst.length >= this.minClicks) {
      this.fired = true;
      return this.burst.length;
    }
    return 0;
  }
}

// ─── Active time ─────────────────────────────────────────────────────────────

/** Time on page = visible time, counting at most 30 s past the last interaction. */
export const ACTIVE_IDLE_CAP_MS = 30_000;

export class ActiveTimer {
  private activeMs = 0;
  private lastAt: number;
  private visible: boolean;

  constructor(now: number, visible: boolean, private readonly idleCap = ACTIVE_IDLE_CAP_MS) {
    this.lastAt = now;
    this.visible = visible;
  }

  private accrue(now: number) {
    if (this.visible) this.activeMs += Math.min(Math.max(0, now - this.lastAt), this.idleCap);
    this.lastAt = Math.max(this.lastAt, now);
  }

  /** Any interaction: scroll, pointer, key, touch. */
  activity(now: number) {
    this.accrue(now);
  }

  setVisible(visible: boolean, now: number) {
    this.accrue(now);
    this.visible = visible;
  }

  /** Total so far, without mutating state. */
  total(now: number): number {
    if (!this.visible) return this.activeMs;
    return this.activeMs + Math.min(Math.max(0, now - this.lastAt), this.idleCap);
  }
}

// ─── Web vitals: CLS session windows ─────────────────────────────────────────

/**
 * Cumulative Layout Shift per the web-vitals definition: shifts are grouped in
 * session windows (gap < 1 s, window ≤ 5 s); CLS is the largest window.
 */
export class ClsAccumulator {
  private windowValue = 0;
  private windowStart = 0;
  private lastTime = 0;
  value = 0;

  add(startTime: number, shift: number, hadRecentInput: boolean) {
    if (hadRecentInput || !(shift > 0)) return;
    if (this.windowValue > 0 && startTime - this.lastTime < 1000 && startTime - this.windowStart < 5000) {
      this.windowValue += shift;
    } else {
      this.windowValue = shift;
      this.windowStart = startTime;
    }
    this.lastTime = startTime;
    if (this.windowValue > this.value) this.value = this.windowValue;
  }
}

// ─── Aggregation math ────────────────────────────────────────────────────────

/** Linear-interpolated percentile (same as Postgres percentile_cont). */
export function percentile(values: number[], p: number): number | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = Math.min(1, Math.max(0, p)) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

export function median(values: number[]): number | null {
  return percentile(values, 0.5);
}

export function ratio(n: number, d: number): number | null {
  return d > 0 ? n / d : null;
}

/** Short, stable CSS-ish selector for grouping friction by element. */
export function describeSelector(chain: Array<{ tag: string; id?: string | null; track?: string | null; section?: string | null; nth?: number }>): string {
  const parts: string[] = [];
  for (const node of chain) {
    if (node.track) {
      parts.unshift(`[data-track=${node.track}]`);
      break;
    }
    if (node.section) {
      parts.unshift(`[section=${node.section}]`);
      break;
    }
    if (node.id && /^[a-zA-Z][\w-]{0,40}$/.test(node.id)) {
      parts.unshift(`#${node.id}`);
      break;
    }
    const tag = node.tag.toLowerCase();
    parts.unshift(node.nth && node.nth > 1 ? `${tag}:nth-of-type(${node.nth})` : tag);
    if (parts.length >= 4) break;
  }
  return parts.join(" > ").slice(0, 200);
}
