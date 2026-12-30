// Ads + landing-page + friction reports for coach-admin.
//
// Loaders run a few grouped queries (no per-row lookups). The aggregation is
// pure (aggregateAds, buildLandingFunnel, …) so the math is unit tested and the
// ?demo=1 sample mode runs through exactly the same code.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isMetaTraffic, median, ratio } from "@/lib/visitor-analytics";

// ─── Filters ──────────────────────────────────────────────────────────────────

export const REPORT_RANGES = ["today", "7d", "30d"] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];
export const DEVICES = ["all", "mobile", "desktop", "tablet"] as const;
export type DeviceFilter = (typeof DEVICES)[number];
export const SOURCES = ["meta", "all"] as const;
export type SourceFilter = (typeof SOURCES)[number];

export const LANDING_PAGES = [
  { slug: "interview-score", path: "/try/interview-score", label: "Interview score" },
  { slug: "resume-rewrite", path: "/try/resume-rewrite", label: "Resume rewrite" },
  { slug: "linkedin-headline", path: "/try/linkedin-headline", label: "LinkedIn headline" },
] as const;

export type ReportFilters = { range: ReportRange; device: DeviceFilter; source: SourceFilter; landing: string };

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const v = Array.isArray(value) ? value[0] : value;
  return (allowed as readonly string[]).includes(`${v}`) ? (v as T) : fallback;
}

export function parseFilters(params: Record<string, string | string[] | undefined>): ReportFilters {
  const landingRaw = `${(Array.isArray(params.landing) ? params.landing[0] : params.landing) ?? "all"}`;
  return {
    range: pick(params.range, REPORT_RANGES, "7d"),
    device: pick(params.device, DEVICES, "all"),
    source: pick(params.source, SOURCES, "meta"),
    landing: /^\/[\w/-]{0,120}$/.test(landingRaw) ? landingRaw : "all",
  };
}

/** Report day boundaries use this zone ("today" = since local midnight). */
export const REPORT_TIMEZONE = process.env.REPORT_TIMEZONE || "America/New_York";

/** Midnight of `now`'s calendar day in `timeZone`, as a UTC Date. */
export function startOfDayInZone(now: Date, timeZone = REPORT_TIMEZONE): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const elapsedMs = ((get("hour") * 60 + get("minute")) * 60 + get("second")) * 1000 + now.getUTCMilliseconds();
  return new Date(now.getTime() - elapsedMs);
}

export function rangeStart(range: ReportRange, now: Date = new Date()): Date {
  if (range === "today") return startOfDayInZone(now);
  return new Date(now.getTime() - (range === "7d" ? 7 : 30) * 86_400_000);
}

// ─── Raw rows ─────────────────────────────────────────────────────────────────

export type SessionRow = {
  id: string;
  visitorId: string;
  userId: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  hasFbclid: boolean | null;
  siteSource: string | null;
  placement: string | null;
  device: string;
  landingPath: string;
  firstSeenAt: Date;
  pages: number | null;
  activeMs: number | null;
  hasActive: boolean | null;
  maxScroll: number | null;
  durationS: number | null;
  exitPath: string | null;
  scroll50: boolean | null;
  formStarted: boolean | null;
  focused: boolean | null;
  typed: boolean | null;
  submitted: boolean | null;
  result: boolean | null;
  tryError: boolean | null;
  signupCta: boolean | null;
  lead: boolean | null;
  signupClient: boolean | null;
  checkoutClick: boolean | null;
  friction: number | null;
};

export type UserRow = {
  userId: string;
  createdAt: Date;
  activatedAt: Date | null;
  checkoutAt: Date | null;
  paidAt: Date | null;
  revenueCents: number;
};

// ─── Ads aggregation ──────────────────────────────────────────────────────────

/** Funnel chain used for step-to-step conversion and "worst step". */
export const AD_CHAIN = ["sessions", "engaged", "formStarted", "result", "signup", "activated", "checkout", "paid"] as const;
export type ChainKey = (typeof AD_CHAIN)[number];

export type AdMetrics = {
  sessions: number;
  visitors: number;
  engaged: number;
  bounces: number;
  medianActiveMs: number | null;
  scroll50: number;
  formStarted: number;
  result: number;
  lead: number;
  signup: number;
  activated: number;
  checkout: number;
  paid: number;
  revenueCents: number;
};

export type MetricKey = keyof AdMetrics;

export type AdRow = {
  key: string;
  campaign: string;
  content: string | null;
  metrics: AdMetrics;
  worst: { key: ChainKey; from: ChainKey; rate: number } | null;
  children?: AdRow[];
};

export type AdsReport = { rows: AdRow[]; totals: AdRow; landingOptions: string[]; exitPages: Array<{ path: string; n: number }> };

/** Engaged = 2+ pages, or 10 s+ active, or started the tool. Bounce = not engaged. */
export function isEngaged(s: Pick<SessionRow, "pages" | "activeMs" | "formStarted" | "result" | "signupCta" | "lead">): boolean {
  return (s.pages ?? 0) >= 2 || (s.activeMs ?? 0) >= 10_000 || Boolean(s.formStarted || s.result || s.signupCta || s.lead);
}

/** The earliest moment after which a user event counts for a session (clock skew allowance). */
const SKEW_MS = 60_000;
const after = (t: Date | null | undefined, start: Date) => Boolean(t && t.getTime() >= start.getTime() - SKEW_MS);

export const NO_CAMPAIGN = "(no campaign)";
export const NO_CONTENT = "(no ad id)";

type Acc = {
  sessions: number;
  visitors: Set<string>;
  engaged: number;
  active: number[];
  scroll50: number;
  formStarted: number;
  result: number;
  lead: number;
  signup: Set<string>;
  activated: Set<string>;
  checkout: Set<string>;
  paid: Set<string>;
  revenue: Map<string, number>;
};

function newAcc(): Acc {
  return { sessions: 0, visitors: new Set(), engaged: 0, active: [], scroll50: 0, formStarted: 0, result: 0, lead: 0, signup: new Set(), activated: new Set(), checkout: new Set(), paid: new Set(), revenue: new Map() };
}

function addSession(acc: Acc, s: SessionRow, user: UserRow | undefined) {
  acc.sessions++;
  acc.visitors.add(s.visitorId);
  if (isEngaged(s)) acc.engaged++;
  if (s.hasActive || (s.activeMs ?? 0) > 0) acc.active.push(s.activeMs ?? 0);
  if (s.scroll50 || (s.maxScroll ?? 0) >= 50) acc.scroll50++;
  if (s.formStarted) acc.formStarted++;
  if (s.result) acc.result++;
  if (s.lead) acc.lead++;
  // Users are counted once per row even if they came through several sessions of the same ad.
  const who = user?.userId ?? `session:${s.id}`;
  const signedUp = Boolean(s.signupClient) || Boolean(user && after(user.createdAt, s.firstSeenAt));
  if (signedUp) acc.signup.add(who);
  // checkout_started is logged server-side per user; the in-session click is a fallback.
  if (s.checkoutClick || (user && after(user.checkoutAt, s.firstSeenAt))) acc.checkout.add(who);
  if (user) {
    if (after(user.activatedAt, s.firstSeenAt)) acc.activated.add(who);
    if (after(user.paidAt, s.firstSeenAt)) acc.paid.add(who);
    if (user.revenueCents > 0 && after(user.paidAt ?? user.createdAt, s.firstSeenAt)) acc.revenue.set(who, user.revenueCents);
  }
}

function finish(acc: Acc): AdMetrics {
  let revenueCents = 0;
  for (const v of acc.revenue.values()) revenueCents += v;
  return {
    sessions: acc.sessions,
    visitors: acc.visitors.size,
    engaged: acc.engaged,
    bounces: acc.sessions - acc.engaged,
    medianActiveMs: median(acc.active),
    scroll50: acc.scroll50,
    formStarted: acc.formStarted,
    result: acc.result,
    lead: acc.lead,
    signup: acc.signup.size,
    activated: acc.activated.size,
    checkout: acc.checkout.size,
    paid: acc.paid.size,
    revenueCents,
  };
}

/** Minimum people at the previous step before a step can be called "worst". */
export const WORST_MIN_BASE = 5;

/** The chain step with the lowest step-to-step conversion (previous step ≥ minBase). */
export function worstStep(m: AdMetrics, minBase = WORST_MIN_BASE): AdRow["worst"] {
  let worst: AdRow["worst"] = null;
  for (let i = 1; i < AD_CHAIN.length; i++) {
    const prev = m[AD_CHAIN[i - 1]];
    const cur = m[AD_CHAIN[i]];
    if (typeof prev !== "number" || typeof cur !== "number" || prev < minBase) continue;
    const rate = cur / prev;
    if (!worst || rate < worst.rate) worst = { key: AD_CHAIN[i], from: AD_CHAIN[i - 1], rate };
  }
  return worst;
}

export function stepRates(m: AdMetrics, key: MetricKey): { ofSessions: number | null; fromPrev: number | null } {
  const v = m[key];
  if (typeof v !== "number") return { ofSessions: null, fromPrev: null };
  const chainIdx = (AD_CHAIN as readonly string[]).indexOf(key);
  let prevKey: MetricKey | null = null;
  if (chainIdx > 0) prevKey = AD_CHAIN[chainIdx - 1];
  else if (key === "lead") prevKey = "result";
  else if (key === "scroll50") prevKey = "sessions";
  const prev = prevKey ? m[prevKey] : null;
  return { ofSessions: ratio(v, m.sessions), fromPrev: typeof prev === "number" ? ratio(v, prev) : null };
}

export function matchesFilters(s: SessionRow, f: Pick<ReportFilters, "device" | "source" | "landing">): boolean {
  if (f.device !== "all" && s.device !== f.device) return false;
  if (f.source === "meta" && !isMetaTraffic({ utmSource: s.utmSource, hasFbclid: s.hasFbclid, siteSource: s.siteSource })) return false;
  if (f.landing !== "all" && s.landingPath !== f.landing) return false;
  return true;
}

export const SORT_KEYS: MetricKey[] = ["sessions", "visitors", "bounces", "medianActiveMs", "scroll50", "formStarted", "result", "lead", "signup", "activated", "checkout", "paid", "revenueCents"];

export function aggregateAds(
  sessions: SessionRow[],
  users: UserRow[],
  filters: Pick<ReportFilters, "device" | "source" | "landing">,
  sort: { key: MetricKey; dir: "asc" | "desc" } = { key: "sessions", dir: "desc" },
): AdsReport {
  const byUser = new Map(users.map((u) => [u.userId, u]));
  const campaigns = new Map<string, { acc: Acc; contents: Map<string, Acc> }>();
  const total = newAcc();
  const landingOptions = new Set<string>();
  const exits = new Map<string, number>();

  for (const s of sessions) {
    if (matchesFilters(s, { ...filters, landing: "all" })) landingOptions.add(s.landingPath);
    if (!matchesFilters(s, filters)) continue;
    const user = s.userId ? byUser.get(s.userId) : undefined;
    const campaign = s.utmCampaign?.trim() || NO_CAMPAIGN;
    const content = s.utmContent?.trim() || NO_CONTENT;
    let c = campaigns.get(campaign);
    if (!c) {
      c = { acc: newAcc(), contents: new Map() };
      campaigns.set(campaign, c);
    }
    let cc = c.contents.get(content);
    if (!cc) {
      cc = newAcc();
      c.contents.set(content, cc);
    }
    addSession(c.acc, s, user);
    addSession(cc, s, user);
    addSession(total, s, user);
    if (s.exitPath) exits.set(s.exitPath, (exits.get(s.exitPath) ?? 0) + 1);
  }

  const cmp = (a: AdRow, b: AdRow) => {
    const av = a.metrics[sort.key] ?? -1;
    const bv = b.metrics[sort.key] ?? -1;
    const d = (av as number) - (bv as number);
    return (sort.dir === "asc" ? d : -d) || b.metrics.sessions - a.metrics.sessions || a.key.localeCompare(b.key);
  };

  const rows: AdRow[] = [];
  for (const [campaign, c] of campaigns) {
    const children: AdRow[] = [];
    for (const [content, acc] of c.contents) {
      const metrics = finish(acc);
      children.push({ key: `${campaign}|${content}`, campaign, content, metrics, worst: worstStep(metrics) });
    }
    children.sort(cmp);
    const metrics = finish(c.acc);
    rows.push({ key: campaign, campaign, content: null, metrics, worst: worstStep(metrics), children });
  }
  rows.sort(cmp);
  const totalMetrics = finish(total);
  return {
    rows,
    totals: { key: "total", campaign: "All ads", content: null, metrics: totalMetrics, worst: worstStep(totalMetrics) },
    landingOptions: [...landingOptions].sort(),
    exitPages: [...exits.entries()].map(([path, n]) => ({ path, n })).sort((a, b) => b.n - a.n || a.path.localeCompare(b.path)).slice(0, 8),
  };
}

// ─── Landing page funnel ──────────────────────────────────────────────────────

export const LANDING_STEPS = [
  { key: "landed", label: "Landed" },
  { key: "engaged", label: "Engaged (not bounced)" },
  { key: "focused", label: "Clicked into the form" },
  { key: "typed", label: "Started typing" },
  { key: "submitted", label: "Submitted" },
  { key: "result", label: "Saw a result" },
  { key: "nextStep", label: "Signup CTA or email lead" },
  { key: "signup", label: "Signed up" },
] as const;
export type LandingStepKey = (typeof LANDING_STEPS)[number]["key"];

export type FunnelStep = { key: string; label: string; value: number; ofFirst: number | null; fromPrev: number | null };

export function buildLandingFunnel(sessions: SessionRow[], users: UserRow[]): FunnelStep[] {
  const byUser = new Map(users.map((u) => [u.userId, u]));
  const counts: Record<LandingStepKey, number> = { landed: 0, engaged: 0, focused: 0, typed: 0, submitted: 0, result: 0, nextStep: 0, signup: 0 };
  for (const s of sessions) {
    const user = s.userId ? byUser.get(s.userId) : undefined;
    counts.landed++;
    if (isEngaged(s)) counts.engaged++;
    if (s.focused || s.formStarted) counts.focused++;
    if (s.typed) counts.typed++;
    if (s.submitted) counts.submitted++;
    if (s.result) counts.result++;
    if (s.signupCta || s.lead) counts.nextStep++;
    if (s.signupClient || (user && after(user.createdAt, s.firstSeenAt))) counts.signup++;
  }
  return toFunnel(LANDING_STEPS.map((step) => ({ key: step.key, label: step.label, value: counts[step.key] })));
}

export function toFunnel(steps: Array<{ key: string; label: string; value: number }>): FunnelStep[] {
  const first = steps[0]?.value ?? 0;
  return steps.map((step, i) => ({
    ...step,
    ofFirst: ratio(step.value, first),
    fromPrev: i === 0 ? null : ratio(step.value, steps[i - 1].value),
  }));
}

export type EventGroupRow = { type: string; k: string | null; v: string | null; n: number; sessions: number };
export type ScrollRow = { bucket: string; n: number };
export type VitalsRow = { device: string; n: number; lcp: number | null; inp: number | null; cls: number | null; ttfb: number | null };

export const SECTION_ORDER = ["hero", "hero-copy", "tool", "result", "unlock", "email-result", "pricing", "plan-search", "plan-growth", "footer"];
export const SCROLL_BUCKETS = ["0-24", "25-49", "50-74", "75-99", "100"];

export type LandingBreakdown = {
  pageSessions: number;
  sections: Array<{ k: string; sessions: number; share: number | null }>;
  ctas: Array<{ k: string; tracked: boolean; sessions: number; clicks: number; ctr: number | null }>;
  fields: Array<{ k: string; focused: number; typed: number; dropOff: number | null }>;
  submitsByChars: Array<{ v: string; n: number }>;
  resultsByScore: Array<{ v: string; n: number }>;
  problems: Array<{ type: string; k: string; n: number; sessions: number }>;
  scroll: Array<{ bucket: string; n: number; share: number | null }>;
  vitals: VitalsRow[];
};

const PROBLEM_TYPES = new Set(["try_error", "lead_error", "field_error", "rage_click", "dead_click", "js_error"]);

export function buildLandingBreakdown(pageSessions: number, events: EventGroupRow[], scroll: ScrollRow[], vitals: VitalsRow[]): LandingBreakdown {
  const sectionMap = new Map<string, number>();
  const ctaMap = new Map<string, { tracked: boolean; sessions: number; clicks: number }>();
  const fieldMap = new Map<string, { focused: number; typed: number }>();
  const chars = new Map<string, number>();
  const scores = new Map<string, number>();
  const problems: LandingBreakdown["problems"] = [];

  for (const e of events) {
    const k = e.k ?? "(none)";
    if (e.type === "section_view") sectionMap.set(k, (sectionMap.get(k) ?? 0) + e.sessions);
    else if (e.type === "click") {
      const tracked = e.v === "true";
      const cur = ctaMap.get(k) ?? { tracked, sessions: 0, clicks: 0 };
      cur.sessions += e.sessions;
      cur.clicks += e.n;
      cur.tracked = cur.tracked || tracked;
      ctaMap.set(k, cur);
    } else if (e.type === "field_focus" || e.type === "field_input") {
      const cur = fieldMap.get(k) ?? { focused: 0, typed: 0 };
      if (e.type === "field_focus") cur.focused += e.sessions;
      else cur.typed += e.sessions;
      fieldMap.set(k, cur);
    } else if (e.type === "try_submit") chars.set(e.v ?? "?", (chars.get(e.v ?? "?") ?? 0) + e.n);
    else if (e.type === "try_result") scores.set(e.v ?? "ok", (scores.get(e.v ?? "ok") ?? 0) + e.n);
    if (PROBLEM_TYPES.has(e.type)) problems.push({ type: e.type, k: e.v && e.type === "field_error" ? `${k} · ${e.v}` : k, n: e.n, sessions: e.sessions });
  }

  const orderIdx = (k: string) => {
    const i = SECTION_ORDER.indexOf(k);
    return i < 0 ? SECTION_ORDER.length : i;
  };
  const scrollTotal = scroll.reduce((a, r) => a + r.n, 0);
  return {
    pageSessions,
    sections: [...sectionMap.entries()]
      .map(([k, sessions]) => ({ k, sessions, share: pageSessions > 0 ? Math.min(1, sessions / pageSessions) : null }))
      .sort((a, b) => orderIdx(a.k) - orderIdx(b.k) || b.sessions - a.sessions),
    ctas: [...ctaMap.entries()]
      .map(([k, c]) => ({ k, ...c, ctr: pageSessions > 0 ? Math.min(1, c.sessions / pageSessions) : null }))
      .sort((a, b) => Number(b.tracked) - Number(a.tracked) || b.sessions - a.sessions)
      .slice(0, 20),
    fields: [...fieldMap.entries()]
      .map(([k, f]) => ({ k, ...f, dropOff: f.focused > 0 ? Math.max(0, 1 - f.typed / f.focused) : null }))
      .sort((a, b) => b.focused - a.focused),
    submitsByChars: [...chars.entries()].map(([v, n]) => ({ v, n })),
    resultsByScore: [...scores.entries()].map(([v, n]) => ({ v, n })),
    problems: problems.sort((a, b) => b.n - a.n).slice(0, 20),
    scroll: SCROLL_BUCKETS.map((bucket) => {
      const n = scroll.find((r) => r.bucket === bucket)?.n ?? 0;
      return { bucket, n, share: ratio(n, scrollTotal) };
    }),
    vitals,
  };
}

// ─── Friction ─────────────────────────────────────────────────────────────────

export const FRICTION_TYPES = ["rage_click", "dead_click", "js_error", "field_error", "signup_error", "try_error", "lead_error", "checkout_error"] as const;
export type FrictionGroup = { type: string; page: string; k: string; n: number; sessions: number; lastAt: Date };
export type FrictionRecent = { id: string; type: string; page: string; k: string; createdAt: Date; sessionId: string };
export type SlowPage = { path: string; device: string; n: number; lcp: number | null; inp: number | null; cls: number | null; ttfb: number | null };

/** Google's "good" thresholds (p75). */
export const VITALS_GOOD = { lcp: 2500, inp: 200, cls: 0.1, ttfb: 800 } as const;

export function isSlow(v: Pick<SlowPage, "lcp" | "inp" | "cls">): boolean {
  return (v.lcp ?? 0) > VITALS_GOOD.lcp || (v.inp ?? 0) > VITALS_GOOD.inp || (v.cls ?? 0) > VITALS_GOOD.cls;
}

// ─── Loaders (read-only) ──────────────────────────────────────────────────────

const MAX_SESSIONS = 50_000;
const UUID_PATTERN = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

export async function loadSessionRows(since: Date, until: Date = new Date()): Promise<SessionRow[]> {
  return prisma.$queryRaw<SessionRow[]>`
    WITH s AS (
      SELECT id, "visitorId", "userId", "utmSource", "utmCampaign", "utmContent", "hasFbclid", "siteSource", "placement",
             coalesce(device, 'desktop') AS device,
             coalesce("landingPath", split_part(coalesce("landingPage", '/'), '?', 1)) AS "landingPath",
             "firstSeenAt"
      FROM "VisitorSession"
      WHERE "firstSeenAt" >= ${since} AND "firstSeenAt" < ${until} AND coalesce(device, '') <> 'bot'
      ORDER BY "firstSeenAt" DESC
      LIMIT ${MAX_SESSIONS}
    ),
    pv AS (
      SELECT p."sessionId",
             count(*)::int AS pages,
             coalesce(sum(p."activeMs"), 0)::int AS "activeMs",
             bool_or(p."activeMs" IS NOT NULL) AS "hasActive",
             coalesce(max(p."maxScroll"), 0)::int AS "maxScroll",
             coalesce(sum(p.duration), 0)::int AS "durationS",
             (array_agg(coalesce(p.path, split_part(p.page, '?', 1)) ORDER BY p."createdAt" DESC))[1] AS "exitPath"
      FROM "VisitorPageView" p
      WHERE p."sessionId" IN (SELECT id FROM s)
      GROUP BY 1
    ),
    ev AS (
      SELECT e."sessionId",
             bool_or(e.type = 'scroll' AND (e.data->>'depth') IN ('50', '75', '90', '100')) AS scroll50,
             bool_or((e.type IN ('field_focus', 'field_input') AND e.data->>'k' LIKE 'try.%') OR e.type IN ('try_question', 'try_submit')) AS "formStarted",
             bool_or(e.type = 'field_focus' AND e.data->>'k' LIKE 'try.%') AS focused,
             bool_or(e.type = 'field_input' AND e.data->>'k' LIKE 'try.%') AS typed,
             bool_or(e.type = 'try_submit') AS submitted,
             bool_or(e.type = 'try_result') AS result,
             bool_or(e.type = 'try_error') AS "tryError",
             bool_or(e.type = 'click' AND e.data->>'k' LIKE 'try-signup-%') AS "signupCta",
             bool_or(e.type = 'lead_success') AS lead,
             bool_or(e.type = 'signup_success') AS "signupClient",
             bool_or(e.type = 'checkout_click') AS "checkoutClick",
             (count(*) FILTER (WHERE e.type IN ('rage_click', 'dead_click', 'js_error')))::int AS friction
      FROM "VisitorEvent" e
      WHERE e."sessionId" IN (SELECT id FROM s) AND e."createdAt" >= ${since}
      GROUP BY 1
    )
    SELECT s.id::text AS id, s."visitorId", s."userId", s."utmSource", s."utmCampaign", s."utmContent", s."hasFbclid",
           s."siteSource", s."placement", s.device, s."landingPath", s."firstSeenAt",
           pv.pages, pv."activeMs", pv."hasActive", pv."maxScroll", pv."durationS", pv."exitPath",
           ev.scroll50, ev."formStarted", ev.focused, ev.typed, ev.submitted, ev.result, ev."tryError",
           ev."signupCta", ev.lead, ev."signupClient", ev."checkoutClick", ev.friction
    FROM s
    LEFT JOIN pv ON pv."sessionId" = s.id
    LEFT JOIN ev ON ev."sessionId" = s.id`;
}

export async function loadUserRows(since: Date, until: Date = new Date()): Promise<UserRow[]> {
  return prisma.$queryRaw<UserRow[]>`
    WITH u AS (
      SELECT DISTINCT "userId"::uuid AS id
      FROM "VisitorSession"
      WHERE "firstSeenAt" >= ${since} AND "firstSeenAt" < ${until} AND "userId" ~ ${UUID_PATTERN}
    ),
    ue AS (
      SELECT e."userId" AS id,
             min(e."createdAt") FILTER (WHERE e."eventName" = 'feature_used') AS activated_at,
             min(e."createdAt") FILTER (WHERE e."eventName" = 'checkout_started') AS checkout_at
      FROM "AppEvent" e
      WHERE e."userId" IN (SELECT id FROM u) AND e."eventName" IN ('feature_used', 'checkout_started')
      GROUP BY 1
    ),
    ae AS (
      SELECT a."ownerUserId" AS id,
             min(e."createdAt") FILTER (WHERE e."eventName" = 'checkout_completed') AS paid_at,
             coalesce(sum(CASE WHEN e."eventName" = 'subscription_payment_succeeded' AND e."createdAt" >= ${since}
                                AND (e."metadataJson"->>'amountPaid') ~ '^[0-9]+$'
                           THEN (e."metadataJson"->>'amountPaid')::bigint ELSE 0 END), 0)::float8 AS revenue_cents
      FROM "AppEvent" e
      JOIN "Account" a ON a.id = e."accountId"
      WHERE a."ownerUserId" IN (SELECT id FROM u) AND e."eventName" IN ('checkout_completed', 'subscription_payment_succeeded')
      GROUP BY 1
    )
    SELECT usr.id::text AS "userId", usr."createdAt" AS "createdAt", ue.activated_at AS "activatedAt", ue.checkout_at AS "checkoutAt",
           ae.paid_at AS "paidAt", coalesce(ae.revenue_cents, 0)::float8 AS "revenueCents"
    FROM "User" usr
    JOIN u ON u.id = usr.id
    LEFT JOIN ue ON ue.id = usr.id
    LEFT JOIN ae ON ae.id = usr.id`;
}

function sessionFilterSql(device: DeviceFilter, source: SourceFilter) {
  const parts: Prisma.Sql[] = [Prisma.sql`coalesce(s.device, '') <> 'bot'`];
  if (device !== "all") parts.push(Prisma.sql`s.device = ${device}`);
  if (source === "meta") {
    parts.push(Prisma.sql`(s."hasFbclid" OR s."siteSource" IS NOT NULL OR lower(coalesce(s."utmSource", '')) IN ('facebook', 'fb', 'ig', 'instagram', 'meta', 'msg', 'messenger', 'an', 'audience_network'))`);
  }
  return Prisma.join(parts, " AND ");
}

export async function loadLandingBreakdown(path: string, since: Date, device: DeviceFilter, source: SourceFilter): Promise<LandingBreakdown> {
  const where = sessionFilterSql(device, source);
  const pvMatch = Prisma.sql`(p.path = ${path} OR (p.path IS NULL AND split_part(p.page, '?', 1) = ${path}))`;
  const [pageSessions, events, scroll, vitals] = await Promise.all([
    prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(DISTINCT p."sessionId")::int AS n
      FROM "VisitorPageView" p JOIN "VisitorSession" s ON s.id = p."sessionId"
      WHERE p."createdAt" >= ${since} AND ${pvMatch} AND ${where}`,
    prisma.$queryRaw<EventGroupRow[]>`
      SELECT e.type,
             e.data->>'k' AS k,
             CASE WHEN e.type = 'click' THEN coalesce(e.data->>'tracked', 'false') ELSE e.data->>'v' END AS v,
             count(*)::int AS n,
             count(DISTINCT e."sessionId")::int AS sessions
      FROM "VisitorEvent" e JOIN "VisitorSession" s ON s.id = e."sessionId"
      WHERE e."createdAt" >= ${since} AND e.page = ${path} AND ${where}
        AND e.type IN ('section_view', 'click', 'field_focus', 'field_input', 'field_error', 'try_submit', 'try_result', 'try_error', 'lead_error', 'rage_click', 'dead_click', 'js_error')
      GROUP BY 1, 2, 3`,
    prisma.$queryRaw<ScrollRow[]>`
      SELECT CASE WHEN coalesce(p."maxScroll", 0) >= 100 THEN '100'
                  WHEN p."maxScroll" >= 75 THEN '75-99'
                  WHEN p."maxScroll" >= 50 THEN '50-74'
                  WHEN p."maxScroll" >= 25 THEN '25-49'
                  ELSE '0-24' END AS bucket,
             count(*)::int AS n
      FROM "VisitorPageView" p JOIN "VisitorSession" s ON s.id = p."sessionId"
      WHERE p."createdAt" >= ${since} AND ${pvMatch} AND p."maxScroll" IS NOT NULL AND ${where}
      GROUP BY 1`,
    prisma.$queryRaw<VitalsRow[]>`
      SELECT coalesce(s.device, 'desktop') AS device,
             count(p."lcpMs")::int AS n,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p."lcpMs") AS lcp,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p."inpMs") AS inp,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p.cls) AS cls,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p."ttfbMs") AS ttfb
      FROM "VisitorPageView" p JOIN "VisitorSession" s ON s.id = p."sessionId"
      WHERE p."createdAt" >= ${since} AND ${pvMatch} AND (p."lcpMs" IS NOT NULL OR p."ttfbMs" IS NOT NULL) AND ${where}
      GROUP BY 1
      ORDER BY 2 DESC`,
  ]);
  return buildLandingBreakdown(pageSessions[0]?.n ?? 0, events, scroll, vitals);
}

export async function loadFriction(since: Date, device: DeviceFilter, source: SourceFilter) {
  const where = sessionFilterSql(device, source);
  const types = Prisma.join(FRICTION_TYPES.map((t) => Prisma.sql`${t}`));
  const [groups, recent, slow] = await Promise.all([
    prisma.$queryRaw<FrictionGroup[]>`
      SELECT e.type, split_part(e.page, '?', 1) AS page,
             coalesce(e.data->>'k', '(none)') || CASE WHEN e.data->>'v' IS NOT NULL THEN ' · ' || (e.data->>'v') ELSE '' END AS k,
             count(*)::int AS n, count(DISTINCT e."sessionId")::int AS sessions, max(e."createdAt") AS "lastAt"
      FROM "VisitorEvent" e JOIN "VisitorSession" s ON s.id = e."sessionId"
      WHERE e."createdAt" >= ${since} AND e.type IN (${types}) AND ${where}
      GROUP BY 1, 2, 3
      ORDER BY 4 DESC, 6 DESC
      LIMIT 200`,
    prisma.$queryRaw<FrictionRecent[]>`
      SELECT e.id::text AS id, e.type, split_part(e.page, '?', 1) AS page, coalesce(e.data->>'k', '(none)') AS k,
             e."createdAt", e."sessionId"::text AS "sessionId"
      FROM "VisitorEvent" e JOIN "VisitorSession" s ON s.id = e."sessionId"
      WHERE e."createdAt" >= ${since} AND e.type IN (${types}) AND ${where}
      ORDER BY e."createdAt" DESC
      LIMIT 40`,
    prisma.$queryRaw<SlowPage[]>`
      SELECT coalesce(p.path, split_part(p.page, '?', 1)) AS path, coalesce(s.device, 'desktop') AS device,
             count(*)::int AS n,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p."lcpMs") AS lcp,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p."inpMs") AS inp,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p.cls) AS cls,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY p."ttfbMs") AS ttfb
      FROM "VisitorPageView" p JOIN "VisitorSession" s ON s.id = p."sessionId"
      WHERE p."createdAt" >= ${since} AND p."lcpMs" IS NOT NULL AND ${where}
      GROUP BY 1, 2
      HAVING count(*) >= 3
      ORDER BY 4 DESC NULLS LAST
      LIMIT 40`,
  ]);
  return { groups, recent, slow };
}
