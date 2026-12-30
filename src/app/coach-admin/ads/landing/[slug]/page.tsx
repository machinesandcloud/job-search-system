import { notFound } from "next/navigation";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import {
  LANDING_PAGES,
  buildLandingFunnel,
  loadLandingBreakdown,
  loadSessionRows,
  loadUserRows,
  matchesFilters,
  parseFilters,
  rangeStart,
  type FunnelStep,
  type LandingBreakdown,
} from "@/lib/ads-report";
import { demoLandingBreakdown, demoSessionData } from "@/lib/ads-report-demo";
import { ReportHeader, fmtVital, num, pct, vitalClass } from "../../ads-ui";

export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<string, string> = {
  try_error: "Tool error", lead_error: "Email lead error", field_error: "Validation error",
  rage_click: "Rage click", dead_click: "Dead click", js_error: "JS error",
};
const ERROR_HINT: Record<string, string> = {
  fallback: "AI fallback shown", rate_limit: "Hourly free-try limit hit", validation: "Input rejected (too short/empty)", server: "Server error", network: "Network failure",
};

function Bar({ value, bad = false }: { value: number | null; bad?: boolean }) {
  return <span className={`ad-bar${bad ? " bad" : ""}`} aria-hidden><i style={{ width: `${Math.max(value && value > 0 ? 2 : 0, Math.round((value ?? 0) * 100))}%` }} /></span>;
}

function Funnel({ steps }: { steps: FunnelStep[] }) {
  let worstIdx = -1;
  let worstRate = 2;
  steps.forEach((s, i) => {
    if (i > 0 && s.fromPrev !== null && steps[i - 1].value >= 5 && s.fromPrev < worstRate) {
      worstRate = s.fromPrev;
      worstIdx = i;
    }
  });
  return (
    <ul className="ad-list">
      {steps.map((s, i) => (
        <li key={s.key}>
          <span className="ad-name">{s.label}</span>
          <span className="ad-val">{num(s.value)} · {pct(s.ofFirst)}</span>
          <Bar value={s.ofFirst} bad={i === worstIdx} />
          <span className="ad-meta">
            {i === 0 ? "sessions that landed here" : <>{i === worstIdx ? <b>{pct(s.fromPrev)}</b> : pct(s.fromPrev)} of previous step{i === worstIdx ? " · biggest drop" : ""}</>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default async function LandingReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireCoachAdminSession();
  const { slug } = await params;
  const lp = LANDING_PAGES.find((p) => p.slug === slug);
  if (!lp) notFound();
  const sp = await searchParams;
  const filters = parseFilters(sp);
  const demo = process.env.NODE_ENV !== "production" && sp.demo === "1";
  const now = new Date();
  const since = rangeStart(filters.range, now);

  let funnel: FunnelStep[] = [];
  let bd: LandingBreakdown | null = null;
  let loadError: string | null = null;
  try {
    const { sessions, users } = demo
      ? demoSessionData(now, filters.range === "30d" ? 30 : filters.range === "7d" ? 7 : 1)
      : await Promise.all([loadSessionRows(since, now), loadUserRows(since, now)]).then(([sessions, users]) => ({ sessions, users }));
    const landed = sessions.filter((s) => matchesFilters(s, { ...filters, landing: lp.path }));
    funnel = buildLandingFunnel(landed, users);
    bd = demo ? demoLandingBreakdown(lp.path, landed.length) : await loadLandingBreakdown(lp.path, since, filters.device, filters.source);
  } catch (error) {
    console.error("[coach-admin/ads/landing] load failed", error);
    loadError = "Landing page data could not be loaded. If this is a fresh deploy, check that the visitor analytics migration ran.";
  }

  return (
    <div className="ad-wrap">
      <ReportHeader active={`landing:${lp.slug}`} title={`Landing · ${lp.label}`} subtitle={`${lp.path} · where visitors drop off and what they touch`} filters={filters} demo={demo} />
      {loadError && <div className="ad-card ad-empty" style={{ color: "#B45309" }}>{loadError}</div>}

      {bd && (
        <>
          <div className="ad-grid two">
            <div className="ad-card">
              <div className="ad-card-h"><b>Step drop-off</b><span>sessions that landed on {lp.path}</span></div>
              {funnel[0]?.value ? <Funnel steps={funnel} /> : <div className="ad-empty">No sessions landed here in this range.</div>}
            </div>
            <div className="ad-card">
              <div className="ad-card-h"><b>Sections actually seen</b><span>% of {num(bd.pageSessions)} sessions on the page</span></div>
              {bd.sections.length === 0 ? <div className="ad-empty">No section views yet.</div> : (
                <ul className="ad-list">
                  {bd.sections.map((s) => (
                    <li key={s.k}>
                      <span className="ad-name">{s.k}</span>
                      <span className="ad-val">{pct(s.share)}</span>
                      <Bar value={s.share} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="ad-grid two">
            <div className="ad-card">
              <div className="ad-card-h"><b>CTA click-through</b><span>sessions clicking ÷ page sessions</span></div>
              {bd.ctas.length === 0 ? <div className="ad-empty">No clicks yet.</div> : (
                <div className="ad-scroll">
                  <table className="ad-table">
                    <thead><tr><th className="ad-left">Element</th><th>Sessions</th><th>Clicks</th><th>CTR</th></tr></thead>
                    <tbody>
                      {bd.ctas.map((c) => (
                        <tr key={c.k}>
                          <td className="ad-mono" title={c.k}>{c.k}{!c.tracked && <span className="ad-chip">text</span>}</td>
                          <td>{num(c.sessions)}</td><td>{num(c.clicks)}</td><td>{pct(c.ctr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="ad-card">
              <div className="ad-card-h"><b>Form field drop-off</b><span>focused but never typed</span></div>
              {bd.fields.length === 0 ? <div className="ad-empty">No form activity yet.</div> : (
                <div className="ad-scroll">
                  <table className="ad-table">
                    <thead><tr><th className="ad-left">Field</th><th>Focused</th><th>Typed</th><th>Drop-off</th></tr></thead>
                    <tbody>
                      {bd.fields.map((f) => (
                        <tr key={f.k}>
                          <td className="ad-mono">{f.k}</td><td>{num(f.focused)}</td><td>{num(f.typed)}</td>
                          <td className={f.dropOff !== null && f.dropOff > 0.4 ? "ad-poor" : undefined}>{pct(f.dropOff)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="ad-grid three">
            <div className="ad-card">
              <div className="ad-card-h"><b>Scroll depth</b><span>deepest point per page view</span></div>
              <ul className="ad-list">
                {bd.scroll.map((s) => (
                  <li key={s.bucket}>
                    <span className="ad-name">{s.bucket}%</span>
                    <span className="ad-val">{num(s.n)} · {pct(s.share)}</span>
                    <Bar value={s.share} />
                  </li>
                ))}
              </ul>
            </div>
            <div className="ad-card">
              <div className="ad-card-h"><b>Submissions</b><span>by characters typed · results by score</span></div>
              {bd.submitsByChars.length === 0 && bd.resultsByScore.length === 0 ? <div className="ad-empty">No submissions yet.</div> : (
                <ul className="ad-list">
                  {bd.submitsByChars.map((c) => (
                    <li key={`c-${c.v}`}><span className="ad-name">{c.v} chars</span><span className="ad-val">{num(c.n)}</span></li>
                  ))}
                  {bd.resultsByScore.map((r) => (
                    <li key={`r-${r.v}`}><span className="ad-name">Result {r.v === "ok" ? "shown" : `score ${r.v}`}</span><span className="ad-val">{num(r.n)}</span></li>
                  ))}
                </ul>
              )}
            </div>
            <div className="ad-card">
              <div className="ad-card-h"><b>Errors, fallbacks, limits</b><span>count · sessions</span></div>
              {bd.problems.length === 0 ? <div className="ad-empty">Nothing went wrong in this range.</div> : (
                <ul className="ad-list">
                  {bd.problems.map((p) => (
                    <li key={`${p.type}-${p.k}`}>
                      <span className="ad-name" title={p.k}>{TYPE_LABEL[p.type] ?? p.type}: {ERROR_HINT[p.k] ?? p.k}</span>
                      <span className="ad-val">{num(p.n)} · {num(p.sessions)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="ad-card">
            <div className="ad-card-h"><b>Core Web Vitals · p75 by device</b><span>good ≤ LCP 2.5s · INP 200ms · CLS 0.10</span></div>
            {bd.vitals.length === 0 ? <div className="ad-empty">No performance samples yet.</div> : (
              <div className="ad-scroll">
                <table className="ad-table">
                  <thead><tr><th className="ad-left">Device</th><th>Samples</th><th>LCP</th><th>INP</th><th>CLS</th><th>TTFB</th></tr></thead>
                  <tbody>
                    {bd.vitals.map((v) => (
                      <tr key={v.device}>
                        <td>{v.device}</td><td>{num(v.n)}</td>
                        <td className={vitalClass("lcp", v.lcp)}>{fmtVital("lcp", v.lcp)}</td>
                        <td className={vitalClass("inp", v.inp)}>{fmtVital("inp", v.inp)}</td>
                        <td className={vitalClass("cls", v.cls)}>{fmtVital("cls", v.cls)}</td>
                        <td className={vitalClass("ttfb", v.ttfb)}>{fmtVital("ttfb", v.ttfb)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="ad-note">
            Funnel counts sessions that landed on this page (same filters as the Ads tab). Sections count as seen when half of the section (or half the
            screen) was visible. Field names only: nothing a visitor types is stored; submissions are bucketed by length. Vitals come from the first page of
            each visit.
          </p>
        </>
      )}
    </div>
  );
}
