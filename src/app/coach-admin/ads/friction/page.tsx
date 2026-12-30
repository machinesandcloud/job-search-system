import Link from "next/link";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import { isSlow, loadFriction, parseFilters, rangeStart, type FrictionGroup, type FrictionRecent, type SlowPage } from "@/lib/ads-report";
import { demoFriction } from "@/lib/ads-report-demo";
import { ReportHeader, fmtVital, num, vitalClass } from "../ads-ui";

export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<string, string> = {
  rage_click: "Rage click", dead_click: "Dead click", js_error: "JS error", field_error: "Validation",
  signup_error: "Signup error", try_error: "Tool error", lead_error: "Lead error", checkout_error: "Checkout error",
};
const TYPE_COLOR: Record<string, string> = {
  rage_click: "#DC2626", dead_click: "#D97706", js_error: "#7C3AED", field_error: "#0891B2",
  signup_error: "#0891B2", try_error: "#DB2777", lead_error: "#DB2777", checkout_error: "#DC2626",
};

function ago(d: Date, now: Date) {
  const s = Math.max(0, Math.floor((now.getTime() - new Date(d).getTime()) / 1000));
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function TypeTag({ type }: { type: string }) {
  return <span style={{ fontSize: 10.5, fontWeight: 700, color: TYPE_COLOR[type] ?? "var(--ca-text3)", textTransform: "uppercase", letterSpacing: ".04em" }}>{TYPE_LABEL[type] ?? type}</span>;
}

export default async function FrictionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireCoachAdminSession();
  const sp = await searchParams;
  const filters = parseFilters(sp);
  const demo = process.env.NODE_ENV !== "production" && sp.demo === "1";
  const now = new Date();
  const since = rangeStart(filters.range, now);

  let data: { groups: FrictionGroup[]; recent: FrictionRecent[]; slow: SlowPage[] } | null = null;
  let loadError: string | null = null;
  try {
    data = demo ? demoFriction(now) : await loadFriction(since, filters.device, filters.source);
  } catch (error) {
    console.error("[coach-admin/ads/friction] load failed", error);
    loadError = "Friction data could not be loaded. If this is a fresh deploy, check that the visitor analytics migration ran.";
  }
  const slowPages = data?.slow.filter(isSlow) ?? [];

  return (
    <div className="ad-wrap">
      <ReportHeader active="friction" title="Friction" subtitle="Rage clicks, dead clicks, errors, validation failures and slow pages, grouped by page and element" filters={filters} demo={demo} />
      {loadError && <div className="ad-card ad-empty" style={{ color: "#B45309" }}>{loadError}</div>}

      {data && (
        <>
          <div className="ad-card">
            <div className="ad-card-h"><b>Grouped by page + element</b><span>events · sessions · last seen</span></div>
            {data.groups.length === 0 ? <div className="ad-empty">No friction recorded in this range.</div> : (
              <ul className="ad-list">
                {data.groups.slice(0, 60).map((g) => (
                  <li key={`${g.type}|${g.page}|${g.k}`}>
                    <span className="ad-name"><TypeTag type={g.type} /> <span className="ad-mono">{g.page}</span></span>
                    <span className="ad-val">{num(g.n)} · {num(g.sessions)}</span>
                    <span className="ad-meta ad-mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={g.k}>{g.k} · {ago(g.lastAt, now)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="ad-grid two">
            <div className="ad-card">
              <div className="ad-card-h"><b>Slow pages</b><span>p75 over Google&apos;s &quot;good&quot; line (LCP 2.5s · INP 200ms · CLS 0.10)</span></div>
              {data.slow.length === 0 ? <div className="ad-empty">Not enough performance samples yet (3+ per page and device).</div> : (
                <div className="ad-scroll">
                  <table className="ad-table" style={{ minWidth: 520 }}>
                    <thead><tr><th className="ad-left">Page</th><th>LCP</th><th>INP</th><th>CLS</th><th>Device</th><th>Views</th></tr></thead>
                    <tbody>
                      {(slowPages.length > 0 ? slowPages : data.slow.slice(0, 5)).map((p) => (
                        <tr key={`${p.path}|${p.device}`}>
                          <td className="ad-mono" title={p.path}>{p.path}</td>
                          <td className={vitalClass("lcp", p.lcp)}>{fmtVital("lcp", p.lcp)}</td>
                          <td className={vitalClass("inp", p.inp)}>{fmtVital("inp", p.inp)}</td>
                          <td className={vitalClass("cls", p.cls)}>{fmtVital("cls", p.cls)}</td>
                          <td>{p.device}</td>
                          <td>{num(p.n)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {slowPages.length === 0 && <div className="ad-empty">All pages are inside the good range; slowest shown.</div>}
                </div>
              )}
            </div>

            <div className="ad-card">
              <div className="ad-card-h"><b>Recent</b><span>tap to open the session</span></div>
              {data.recent.length === 0 ? <div className="ad-empty">Nothing recent.</div> : (
                <ul className="ad-list">
                  {data.recent.map((r) => (
                    <li key={r.id}>
                      <Link href={`/coach-admin/visitors/${r.sessionId}${demo ? "?demo=1" : ""}`} className="ad-name" style={{ textDecoration: "none", display: "block" }}>
                        <TypeTag type={r.type} /> <span className="ad-mono">{r.page}</span>
                      </Link>
                      <span className="ad-val" style={{ fontWeight: 500, color: "var(--ca-text3)" }}>{ago(r.createdAt, now)}</span>
                      <span className="ad-meta ad-mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.k}>{r.k}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <p className="ad-note">
            Rage click = 3+ clicks within 600 ms in the same spot. Dead click = a click on something that is not a link, button or field, after which nothing on
            the page changed for 700 ms. JS errors are de-duplicated per page view. Validation errors record the field and the error type only, never what was typed.
          </p>
        </>
      )}
    </div>
  );
}
