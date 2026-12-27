// Pipeline dashboard data: visitors -> free results -> leads -> signups -> activated
// -> paywall -> checkout -> paid, plus renewals, churn and revenue, grouped by source.
//
// The loader runs a handful of GROUP BY queries (no per-row lookups); the pure
// aggregatePipeline() turns their rows into per-source metrics so it can be unit tested.

import { prisma } from "@/lib/db";
import { deriveSourceKey } from "@/lib/attribution";

export const PIPELINE_RANGES = [7, 30, 90] as const;
export type PipelineRange = (typeof PIPELINE_RANGES)[number];

export const FUNNEL_STEPS = [
  { key: "visitors", label: "Visitors" },
  { key: "tryResults", label: "Free results" },
  { key: "leads", label: "Leads" },
  { key: "signups", label: "Signups" },
  { key: "activated", label: "Activated" },
  { key: "paywall", label: "Paywall hits" },
  { key: "checkoutStarted", label: "Checkout started" },
  { key: "paid", label: "Paid" },
] as const;

export type MetricKey = (typeof FUNNEL_STEPS)[number]["key"] | "renewals" | "churned";
export type Metrics = Record<MetricKey, number>;

export type SourceRow = { source: string; metrics: Metrics; revenueCents: number };
export type PipelineData = {
  rangeDays: number;
  since: Date;
  totals: SourceRow;
  sources: SourceRow[];
};

// ─── Raw query rows ───────────────────────────────────────────────────────────

export type VisitorRow = { utm: string | null; from_param: string | null; fb: boolean | null; ref_host: string | null; n: number };
export type SourcedEventRow = { event: string; source: string | null; n: number; distinct_email: number };
export type SourceCountRow = { source: string | null; n: number };
export type UserEventRow = { event: string; source: string | null; users: number };
export type AccountEventRow = { event: string; source: string | null; accounts: number; renewals: number; revenue_cents: number };

export type PipelineRawRows = {
  visitors: VisitorRow[];
  sourcedEvents: SourcedEventRow[];
  signups: SourceCountRow[];
  activated: SourceCountRow[];
  userEvents: UserEventRow[];
  accountEvents: AccountEventRow[];
};

export function emptyMetrics(): Metrics {
  return { visitors: 0, tryResults: 0, leads: 0, signups: 0, activated: 0, paywall: 0, checkoutStarted: 0, paid: 0, renewals: 0, churned: 0 };
}

function normalizeSource(source: string | null | undefined) {
  const s = `${source ?? ""}`.trim().toLowerCase();
  return s || "direct";
}

function safeDecode(value: string | null) {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Pure: groups all raw rows into per-source metrics, sorted by visitors then signups. */
export function aggregatePipeline(rows: PipelineRawRows, ownHosts: string[] = []): { totals: SourceRow; sources: SourceRow[] } {
  const bySource = new Map<string, SourceRow>();
  const row = (source: string | null | undefined) => {
    const key = normalizeSource(source);
    let entry = bySource.get(key);
    if (!entry) {
      entry = { source: key, metrics: emptyMetrics(), revenueCents: 0 };
      bySource.set(key, entry);
    }
    return entry;
  };
  const n = (value: unknown) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
  };

  for (const v of rows.visitors) {
    const key = deriveSourceKey({ source: v.utm, fbclid: Boolean(v.fb), from: safeDecode(v.from_param), referrer: v.ref_host, ownHosts });
    row(key).metrics.visitors += n(v.n);
  }
  for (const e of rows.sourcedEvents) {
    if (e.event === "try_result") row(e.source).metrics.tryResults += n(e.n);
    if (e.event === "lead_captured") row(e.source).metrics.leads += n(e.distinct_email);
  }
  for (const s of rows.signups) row(s.source).metrics.signups += n(s.n);
  for (const a of rows.activated) row(a.source).metrics.activated += n(a.n);
  for (const u of rows.userEvents) {
    if (u.event === "subscription_upgrade_required") row(u.source).metrics.paywall += n(u.users);
    if (u.event === "checkout_started") row(u.source).metrics.checkoutStarted += n(u.users);
  }
  for (const a of rows.accountEvents) {
    const entry = row(a.source);
    if (a.event === "checkout_completed") entry.metrics.paid += n(a.accounts);
    if (a.event === "subscription_canceled") entry.metrics.churned += n(a.accounts);
    if (a.event === "subscription_payment_succeeded") {
      entry.metrics.renewals += n(a.renewals);
      entry.revenueCents += n(a.revenue_cents);
    }
  }

  const sources = [...bySource.values()].sort(
    (x, y) => y.metrics.visitors - x.metrics.visitors || y.metrics.signups - x.metrics.signups || y.revenueCents - x.revenueCents || x.source.localeCompare(y.source),
  );
  const totals: SourceRow = { source: "all", metrics: emptyMetrics(), revenueCents: 0 };
  for (const s of sources) {
    for (const key of Object.keys(totals.metrics) as MetricKey[]) totals.metrics[key] += s.metrics[key];
    totals.revenueCents += s.revenueCents;
  }
  return { totals, sources };
}

/** Step-to-step conversion; null when the previous step is 0. */
export function stepConversions(metrics: Metrics): Array<{ key: MetricKey; label: string; value: number; fromPrev: number | null }> {
  return FUNNEL_STEPS.map((step, i) => {
    const value = metrics[step.key];
    if (i === 0) return { key: step.key, label: step.label, value, fromPrev: null };
    const prev = metrics[FUNNEL_STEPS[i - 1].key];
    return { key: step.key, label: step.label, value, fromPrev: prev > 0 ? value / prev : null };
  });
}

export function parseRange(value: unknown): PipelineRange {
  const num = Number(Array.isArray(value) ? value[0] : value);
  return (PIPELINE_RANGES as readonly number[]).includes(num) ? (num as PipelineRange) : 30;
}

// ─── Loader ───────────────────────────────────────────────────────────────────

/** Six grouped queries in parallel. Read-only. */
export async function loadPipeline(rangeDays: PipelineRange, now: Date = new Date()): Promise<PipelineData> {
  const since = new Date(now.getTime() - rangeDays * 86_400_000);

  const [visitors, sourcedEvents, signups, activated, userEvents, accountEvents] = await Promise.all([
    prisma.$queryRaw<VisitorRow[]>`
      SELECT lower(nullif(trim("utmSource"), '')) AS utm,
             substring("landingPage" from '[?&]from=([^&#]+)') AS from_param,
             ("landingPage" ~ '[?&]fbclid=') AS fb,
             lower(substring("referrer" from '^[a-zA-Z]+://(?:www\\.)?([^/:?#]+)')) AS ref_host,
             COUNT(DISTINCT "visitorId")::int AS n
      FROM "VisitorSession"
      WHERE "firstSeenAt" >= ${since} AND coalesce("device", '') <> 'bot'
      GROUP BY 1, 2, 3, 4`,
    prisma.$queryRaw<SourcedEventRow[]>`
      SELECT "eventName" AS event,
             coalesce("metadataJson"->>'source', 'direct') AS source,
             COUNT(*)::int AS n,
             COUNT(DISTINCT "metadataJson"->>'email')::int AS distinct_email
      FROM "AppEvent"
      WHERE "eventName" IN ('try_result', 'lead_captured') AND "createdAt" >= ${since}
      GROUP BY 1, 2`,
    prisma.$queryRaw<SourceCountRow[]>`
      SELECT coalesce(ua."source", 'unattributed') AS source, COUNT(*)::int AS n
      FROM "User" u
      LEFT JOIN "UserAttribution" ua ON ua."userId" = u."id"
      WHERE u."createdAt" >= ${since} AND u."role"::text = 'member'
      GROUP BY 1`,
    prisma.$queryRaw<SourceCountRow[]>`
      SELECT coalesce(ua."source", 'unattributed') AS source, COUNT(*)::int AS n
      FROM (
        SELECT "userId" FROM "AppEvent"
        WHERE "eventName" = 'feature_used' AND "userId" IS NOT NULL
        GROUP BY "userId"
        HAVING MIN("createdAt") >= ${since}
      ) f
      LEFT JOIN "UserAttribution" ua ON ua."userId" = f."userId"
      GROUP BY 1`,
    prisma.$queryRaw<UserEventRow[]>`
      SELECT e."eventName" AS event, coalesce(ua."source", 'unattributed') AS source, COUNT(DISTINCT e."userId")::int AS users
      FROM "AppEvent" e
      LEFT JOIN "UserAttribution" ua ON ua."userId" = e."userId"
      WHERE e."eventName" IN ('subscription_upgrade_required', 'checkout_started')
        AND e."createdAt" >= ${since} AND e."userId" IS NOT NULL
      GROUP BY 1, 2`,
    prisma.$queryRaw<AccountEventRow[]>`
      SELECT e."eventName" AS event,
             coalesce(ua."source", nullif(e."metadataJson"->>'source', ''), 'unattributed') AS source,
             COUNT(DISTINCT e."accountId")::int AS accounts,
             (COUNT(*) FILTER (WHERE e."metadataJson"->>'billingReason' = 'subscription_cycle'))::int AS renewals,
             coalesce(SUM(CASE WHEN e."eventName" = 'subscription_payment_succeeded'
                               AND (e."metadataJson"->>'amountPaid') ~ '^[0-9]+$'
                          THEN (e."metadataJson"->>'amountPaid')::bigint ELSE 0 END), 0)::float8 AS revenue_cents
      FROM "AppEvent" e
      LEFT JOIN "Account" a ON a."id" = e."accountId"
      LEFT JOIN "UserAttribution" ua ON ua."userId" = a."ownerUserId"
      WHERE e."eventName" IN ('checkout_completed', 'subscription_payment_succeeded', 'subscription_canceled')
        AND e."createdAt" >= ${since} AND e."accountId" IS NOT NULL
      GROUP BY 1, 2`,
  ]);

  const { totals, sources } = aggregatePipeline({ visitors, sourcedEvents, signups, activated, userEvents, accountEvents });
  return { rangeDays, since, totals, sources };
}

/** Deterministic sample rows for local screenshots / non-production preview only. */
export function samplePipelineRows(): PipelineRawRows {
  return {
    visitors: [
      { utm: "facebook", from_param: null, fb: true, ref_host: "l.facebook.com", n: 1840 },
      { utm: null, from_param: null, fb: false, ref_host: "google.com", n: 420 },
      { utm: null, from_param: null, fb: false, ref_host: null, n: 260 },
      { utm: null, from_param: "try-interview-score", fb: false, ref_host: "zaricoach.com", n: 75 },
      { utm: "newsletter", from_param: null, fb: false, ref_host: null, n: 64 },
    ],
    sourcedEvents: [
      { event: "try_result", source: "facebook", n: 512, distinct_email: 0 },
      { event: "try_result", source: "google.com", n: 61, distinct_email: 0 },
      { event: "lead_captured", source: "facebook", n: 140, distinct_email: 131 },
      { event: "lead_captured", source: "direct", n: 9, distinct_email: 9 },
    ],
    signups: [
      { source: "facebook", n: 96 },
      { source: "google.com", n: 22 },
      { source: "direct", n: 14 },
      { source: "unattributed", n: 8 },
    ],
    activated: [
      { source: "facebook", n: 71 },
      { source: "google.com", n: 15 },
      { source: "direct", n: 9 },
      { source: "unattributed", n: 4 },
    ],
    userEvents: [
      { event: "subscription_upgrade_required", source: "facebook", users: 44 },
      { event: "subscription_upgrade_required", source: "google.com", users: 9 },
      { event: "checkout_started", source: "facebook", users: 19 },
      { event: "checkout_started", source: "google.com", users: 4 },
      { event: "checkout_started", source: "unattributed", users: 1 },
    ],
    accountEvents: [
      { event: "checkout_completed", source: "facebook", accounts: 11, renewals: 0, revenue_cents: 0 },
      { event: "checkout_completed", source: "google.com", accounts: 3, renewals: 0, revenue_cents: 0 },
      { event: "subscription_payment_succeeded", source: "facebook", accounts: 13, renewals: 2, revenue_cents: 51900 },
      { event: "subscription_payment_succeeded", source: "google.com", accounts: 3, renewals: 0, revenue_cents: 8700 },
      { event: "subscription_canceled", source: "facebook", accounts: 1, renewals: 0, revenue_cents: 0 },
    ],
  };
}
