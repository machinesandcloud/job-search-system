import Link from "next/link";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import {
  AD_CHAIN,
  SORT_KEYS,
  aggregateAds,
  loadSessionRows,
  loadUserRows,
  parseFilters,
  rangeStart,
  stepRates,
  type AdRow,
  type AdsReport,
  type MetricKey,
  type ReportFilters,
} from "@/lib/ads-report";
import { demoSessionData } from "@/lib/ads-report-demo";
import { ratio } from "@/lib/visitor-analytics";
import { ReportHeader, dollars, filterHref, num, pct, secs } from "./ads-ui";

export const dynamic = "force-dynamic";

const COLUMNS: Array<{ key: MetricKey; label: string; kind: "count" | "step" | "pct" | "time" | "money" }> = [
  { key: "sessions", label: "Sessions", kind: "count" },
  { key: "visitors", label: "Visitors", kind: "count" },
  { key: "bounces", label: "Bounce", kind: "pct" },
  { key: "medianActiveMs", label: "Med. active", kind: "time" },
  { key: "scroll50", label: "Scroll ≥50%", kind: "step" },
  { key: "formStarted", label: "Form started", kind: "step" },
  { key: "result", label: "Result shown", kind: "step" },
  { key: "lead", label: "Lead", kind: "step" },
  { key: "signup", label: "Signup", kind: "step" },
  { key: "activated", label: "Activated", kind: "step" },
  { key: "checkout", label: "Checkout", kind: "step" },
  { key: "paid", label: "Paid", kind: "step" },
  { key: "revenueCents", label: "Revenue", kind: "money" },
];

const STEP_LABEL: Record<string, string> = {
  sessions: "Session", engaged: "Engaged", formStarted: "Form started", result: "Result", signup: "Signup", activated: "Activated", checkout: "Checkout", paid: "Paid",
};

function Cell({ row, col }: { row: AdRow; col: (typeof COLUMNS)[number] }) {
  const m = row.metrics;
  const v = m[col.key];
  const worst = row.worst && row.worst.key === col.key;
  // "Engaged" has no column of its own: a weak engaged step shows on Bounce.
  if (col.kind === "pct") {
    const weak = row.worst?.key === "engaged";
    return <td className={weak ? "ad-worst" : undefined}>{pct(ratio(m.bounces, m.sessions))}{weak && <span className="ad-c">{pct(row.worst!.rate)} engage</span>}</td>;
  }
  if (col.kind === "time") return <td>{secs(m.medianActiveMs)}</td>;
  if (col.kind === "money") return <td>{dollars(m.revenueCents)}</td>;
  if (col.kind === "count") return <td>{num(v ?? 0)}</td>;
  const r = stepRates(m, col.key);
  return (
    <td className={worst ? "ad-worst" : undefined} title={worst ? "Biggest drop for this ad" : undefined}>
      {num(v ?? 0)}
      <span className="ad-c">{pct(r.ofSessions)} · {pct(r.fromPrev)}</span>
    </td>
  );
}

function AdsTable({ report, filters, demo, sort }: { report: AdsReport; filters: ReportFilters; demo: boolean; sort: { key: MetricKey; dir: "asc" | "desc" } }) {
  return (
    <div className="ad-scroll">
      <table className="ad-table" style={{ minWidth: 1180 }}>
        <thead>
          <tr>
            <th scope="col" className="ad-left">Campaign / ad</th>
            {COLUMNS.map((c) => {
              const active = sort.key === c.key;
              const dir = active && sort.dir === "desc" ? "asc" : "desc";
              return (
                <th key={c.key} scope="col" aria-sort={active ? (sort.dir === "desc" ? "descending" : "ascending") : undefined}>
                  <Link href={filterHref("/coach-admin/ads", filters, demo, { sort: c.key, dir })} aria-current={active ? "true" : undefined}>
                    {c.label}{active ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
                  </Link>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <FragmentRows key={row.key} row={row} />
          ))}
          <tr className="ad-total">
            <td>All ads</td>
            {COLUMNS.map((c) => <Cell key={c.key} row={report.totals} col={c} />)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function FragmentRows({ row }: { row: AdRow }) {
  return (
    <>
      <tr className="ad-camp">
        <td title={row.campaign}>{row.campaign}</td>
        {COLUMNS.map((c) => <Cell key={c.key} row={row} col={c} />)}
      </tr>
      {(row.children ?? []).map((child) => (
        <tr key={child.key} className="ad-child">
          <td title={child.content ?? ""}>{child.content}</td>
          {COLUMNS.map((c) => <Cell key={c.key} row={child} col={c} />)}
        </tr>
      ))}
    </>
  );
}

function LeakList({ report }: { report: AdsReport }) {
  const ads = report.rows.flatMap((r) => (r.children ?? []).map((c) => ({ ...c, label: `${c.content}`, campaign: r.campaign })));
  ads.sort((a, b) => b.metrics.sessions - a.metrics.sessions);
  if (ads.length === 0) return <div className="ad-empty">No ad sessions in this range yet.</div>;
  return (
    <ul className="ad-list">
      {ads.slice(0, 12).map((ad) => (
        <li key={ad.key}>
          <span className="ad-name" title={`${ad.campaign} / ${ad.label}`}>{ad.label}</span>
          <span className="ad-val">{num(ad.metrics.sessions)} sess · {pct(ratio(ad.metrics.signup, ad.metrics.sessions))} signup</span>
          <span className={`ad-bar${ad.worst && ad.worst.rate < 0.3 ? " bad" : ""}`} aria-hidden>
            <i style={{ width: `${Math.max(2, Math.round((ad.worst?.rate ?? 0) * 100))}%` }} />
          </span>
          <span className="ad-meta">
            {ad.worst ? (
              <>Biggest drop: {STEP_LABEL[ad.worst.from]} → {STEP_LABEL[ad.worst.key]} <b>{pct(ad.worst.rate)}</b> continue</>
            ) : (
              <>Not enough traffic yet to call a weakest step</>
            )}
            {" · "}{ad.campaign}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default async function AdsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireCoachAdminSession();
  const params = await searchParams;
  const filters = parseFilters(params);
  const demo = process.env.NODE_ENV !== "production" && params.demo === "1";
  const sortKey = (SORT_KEYS as string[]).includes(`${params.sort}`) ? (params.sort as MetricKey) : "sessions";
  const sort = { key: sortKey, dir: params.dir === "asc" ? ("asc" as const) : ("desc" as const) };
  const now = new Date();
  const since = rangeStart(filters.range, now);

  let report: AdsReport | null = null;
  let loadError: string | null = null;
  try {
    const { sessions, users } = demo
      ? demoSessionData(now, filters.range === "30d" ? 30 : filters.range === "7d" ? 7 : 1)
      : await Promise.all([loadSessionRows(since, now), loadUserRows(since, now)]).then(([sessions, users]) => ({ sessions, users }));
    report = aggregateAds(sessions, users, filters, sort);
  } catch (error) {
    console.error("[coach-admin/ads] load failed", error);
    loadError = "Ads data could not be loaded. If this is a fresh deploy, check that the visitor analytics migration ran.";
  }

  const t = report?.totals.metrics;
  return (
    <div className="ad-wrap">
      <ReportHeader active="ads" title="Ads" subtitle="Every ad from click to paid, with the step where it loses people" filters={filters} demo={demo} />

      {report && report.landingOptions.length > 1 && (
        <div className="ad-filters">
          <span className="ad-flabel">Landing</span>
          <div className="ad-pills" role="group" aria-label="Landing page">
            <Link href={filterHref("/coach-admin/ads", filters, demo, { landing: "all" })} aria-current={filters.landing === "all" ? "true" : undefined}>All</Link>
            {report.landingOptions.slice(0, 8).map((lp) => (
              <Link key={lp} href={filterHref("/coach-admin/ads", filters, demo, { landing: lp })} aria-current={filters.landing === lp ? "true" : undefined}>{lp}</Link>
            ))}
          </div>
        </div>
      )}

      {loadError && <div className="ad-card ad-empty" style={{ color: "#B45309" }}>{loadError}</div>}

      {report && t && (
        <>
          <div className="ad-card">
            <div className="ad-kpis">
              <div className="ad-kpi"><div className="ad-kpi-l">Sessions</div><div className="ad-kpi-v">{num(t.sessions)}</div><div className="ad-kpi-s">{num(t.visitors)} visitors</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Bounce</div><div className="ad-kpi-v">{pct(ratio(t.bounces, t.sessions))}</div><div className="ad-kpi-s">1 page, &lt;10s, no tool use</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Median active</div><div className="ad-kpi-v">{secs(t.medianActiveMs)}</div><div className="ad-kpi-s">visible + interacting</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Form started</div><div className="ad-kpi-v">{pct(ratio(t.formStarted, t.sessions))}</div><div className="ad-kpi-s">{num(t.formStarted)} sessions</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Result shown</div><div className="ad-kpi-v">{pct(ratio(t.result, t.sessions))}</div><div className="ad-kpi-s">{pct(ratio(t.result, t.formStarted))} of starters</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Signups</div><div className="ad-kpi-v">{num(t.signup)}</div><div className="ad-kpi-s">{pct(ratio(t.signup, t.sessions))} of sessions · {num(t.lead)} leads</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Paid</div><div className="ad-kpi-v" style={{ color: "#16A34A" }}>{num(t.paid)}</div><div className="ad-kpi-s">{num(t.checkout)} reached checkout</div></div>
              <div className="ad-kpi"><div className="ad-kpi-l">Revenue</div><div className="ad-kpi-v">{dollars(t.revenueCents)}</div><div className="ad-kpi-s">paid in range</div></div>
            </div>
          </div>

          <div className="ad-grid two">
            <div className="ad-card">
              <div className="ad-card-h"><b>Where each ad loses people</b><span>weakest step-to-step conversion</span></div>
              <LeakList report={report} />
            </div>
            <div className="ad-card">
              <div className="ad-card-h"><b>Exit pages</b><span>last page seen in the session</span></div>
              {report.exitPages.length === 0 ? <div className="ad-empty">No sessions yet.</div> : (
                <ul className="ad-list">
                  {report.exitPages.map((e) => (
                    <li key={e.path}>
                      <span className="ad-name ad-mono">{e.path}</span>
                      <span className="ad-val">{num(e.n)} · {pct(ratio(e.n, t.sessions))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="ad-card">
            <div className="ad-card-h"><b>By campaign → ad</b><span>count · % of sessions · % of previous step · red = biggest drop</span></div>
            {report.rows.length === 0 ? <div className="ad-empty">No sessions match these filters yet.</div> : <AdsTable report={report} filters={filters} demo={demo} sort={sort} />}
          </div>

          <p className="ad-note">
            Ad = utm_campaign → utm_content. Steps chain {AD_CHAIN.map((k) => STEP_LABEL[k]).join(" → ")}; lead and scroll are side steps (lead is measured from
            result, scroll from sessions). On-site steps count sessions; signup onward counts people (a visitor linked to an account at signup or login),
            once per ad, if it happened after the ad session started. Someone who clicked two different ads counts under both. Bots and Do Not Track
            visitors are excluded. &quot;Meta ads&quot; = fbclid, a Meta utm_source, or a Meta site source. The biggest drop needs at least 5 people at the previous step.
          </p>
        </>
      )}
    </div>
  );
}
