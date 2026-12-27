import Link from "next/link";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import {
  FUNNEL_STEPS,
  PIPELINE_RANGES,
  aggregatePipeline,
  loadPipeline,
  parseRange,
  samplePipelineRows,
  stepConversions,
  type PipelineData,
  type SourceRow,
} from "@/lib/pipeline";

export const dynamic = "force-dynamic";

function dollars(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
}

function pctLabel(ratio: number | null) {
  if (ratio === null) return "—";
  const pct = ratio * 100;
  return `${pct >= 10 || pct === 0 ? Math.round(pct) : pct.toFixed(1)}%`;
}

function ratio(n: number, d: number) {
  return d > 0 ? n / d : null;
}

function samplePipelineData(range: number): PipelineData {
  return { rangeDays: range, since: new Date(Date.now() - range * 86_400_000), ...aggregatePipeline(samplePipelineRows()) };
}

const STYLES = `
.pl-wrap{display:flex;flex-direction:column;gap:16px;min-width:0}
.pl-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px}
.pl-range{display:inline-flex;border:1px solid var(--ca-bd);border-radius:9px;overflow:hidden;background:var(--ca-card)}
.pl-range a{padding:8px 14px;font-size:12.5px;font-weight:600;color:var(--ca-text2);text-decoration:none;min-width:44px;text-align:center}
.pl-range a[aria-current="page"]{background:#2563EB;color:#fff}
.pl-card{border-radius:10px;border:1px solid var(--ca-bd);background:var(--ca-card);overflow:hidden;min-width:0}
.pl-card-h{padding:10px 14px;border-bottom:1px solid var(--ca-bd);background:var(--ca-raise);display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.pl-card-h span:first-child{font-size:12.5px;font-weight:700;color:var(--ca-text)}
.pl-card-h span:last-child{font-size:11px;color:var(--ca-text3)}
.pl-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.pl-kpi{padding:14px 16px;border-top:1px solid var(--ca-bd);border-left:1px solid var(--ca-bd);margin:-1px 0 0 -1px}
.pl-kpi-l{font-size:10.5px;font-weight:600;color:var(--ca-text3);text-transform:uppercase;letter-spacing:.07em;margin-bottom:6px}
.pl-kpi-v{font-size:22px;font-weight:700;color:var(--ca-text);letter-spacing:-.03em;line-height:1}
.pl-kpi-s{font-size:11px;color:var(--ca-text3);margin-top:5px}
.pl-funnel{list-style:none;margin:0;padding:6px 0}
.pl-step{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:9px 14px;align-items:center}
.pl-step-name{font-size:13px;font-weight:600;color:var(--ca-text)}
.pl-step-val{font-size:13px;font-weight:700;color:var(--ca-text);font-variant-numeric:tabular-nums;text-align:right}
.pl-step-bar{grid-column:1 / -1;height:6px;border-radius:99px;background:var(--ca-raise);overflow:hidden}
.pl-step-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#2563EB,#60A5FA)}
.pl-step-conv{grid-column:1 / -1;font-size:11px;color:var(--ca-text3)}
.pl-step-conv b{color:var(--ca-text2);font-weight:700}
.pl-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.pl-table{border-collapse:collapse;width:100%;min-width:980px;font-size:12.5px}
.pl-table th{position:sticky;top:0;background:var(--ca-raise);font-size:10px;font-weight:700;color:var(--ca-text3);text-transform:uppercase;letter-spacing:.06em;text-align:right;padding:8px 10px;border-bottom:1px solid var(--ca-bd);white-space:nowrap}
.pl-table td{padding:9px 10px;border-bottom:1px solid var(--ca-bd);text-align:right;color:var(--ca-text);font-variant-numeric:tabular-nums;white-space:nowrap}
.pl-table th:first-child,.pl-table td:first-child{text-align:left;position:sticky;left:0;background:var(--ca-card);z-index:1;max-width:150px;overflow:hidden;text-overflow:ellipsis}
.pl-table th:first-child{background:var(--ca-raise)}
.pl-table tr.pl-total td{font-weight:700;background:var(--ca-raise)}
.pl-conv{display:block;font-size:10.5px;color:var(--ca-text3);font-weight:500}
.pl-note{font-size:11.5px;color:var(--ca-text3);line-height:1.55;margin:0}
.pl-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
@media (min-width:900px){
  .pl-kpis{grid-template-columns:repeat(6,minmax(0,1fr))}
  .pl-funnel{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 8px}
}
@media (min-width:1600px){
  .pl-grid{grid-template-columns:minmax(0,360px) minmax(0,1fr)}
  .pl-funnel{display:block}
}
`;

function SourceTable({ data }: { data: PipelineData }) {
  const rows: Array<SourceRow & { total?: boolean }> = [...data.sources, { ...data.totals, source: "All sources", total: true }];
  return (
    <div className="pl-scroll">
      <table className="pl-table">
        <thead>
          <tr>
            <th scope="col">Source</th>
            {FUNNEL_STEPS.map((step) => <th key={step.key} scope="col">{step.label}</th>)}
            <th scope="col">Renewals</th>
            <th scope="col">Churned</th>
            <th scope="col">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const steps = stepConversions(row.metrics);
            return (
              <tr key={row.source} className={row.total ? "pl-total" : undefined}>
                <td title={row.source}>{row.source}</td>
                {steps.map((step, i) => (
                  <td key={step.key}>
                    {step.value.toLocaleString("en-US")}
                    {i > 0 && <span className="pl-conv">{pctLabel(step.fromPrev)}</span>}
                  </td>
                ))}
                <td>{row.metrics.renewals}</td>
                <td>{row.metrics.churned}</td>
                <td>{dollars(row.revenueCents)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ range?: string; demo?: string }> }) {
  await requireCoachAdminSession();
  const params = await searchParams;
  const range = parseRange(params.range);
  // Sample data only outside production, for local layout checks without a database.
  const demo = process.env.NODE_ENV !== "production" && params.demo === "1";

  let data: PipelineData | null = null;
  let loadError: string | null = null;
  if (demo) {
    data = samplePipelineData(range);
  } else {
    try {
      data = await loadPipeline(range);
    } catch (error) {
      console.error("[coach-admin/pipeline] load failed", error);
      loadError = "Pipeline data could not be loaded. If this is a fresh deploy, check that the UserAttribution migration ran.";
    }
  }

  const t = data?.totals.metrics;
  const funnel = data ? stepConversions(data.totals.metrics) : [];
  const maxStep = Math.max(1, ...funnel.map((s) => s.value));
  const demoSuffix = demo ? "&demo=1" : "";

  return (
    <div className="pl-wrap">
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      <div className="pl-head">
        <div>
          <h1 style={{ fontSize: 17, fontWeight: 700, color: "var(--ca-text)", letterSpacing: "-0.02em", margin: 0 }}>Pipeline</h1>
          <p style={{ fontSize: 12, color: "var(--ca-text3)", margin: "2px 0 0" }}>
            Visitor to paid, by source · last {range} days{demo ? " · sample data" : ""}
          </p>
        </div>
        <nav className="pl-range" aria-label="Date range">
          {PIPELINE_RANGES.map((r) => (
            <Link key={r} href={`/coach-admin/pipeline?range=${r}${demoSuffix}`} aria-current={r === range ? "page" : undefined}>
              {r}d
            </Link>
          ))}
        </nav>
      </div>

      {loadError && (
        <div className="pl-card" style={{ padding: 16, fontSize: 13, color: "#B45309" }}>{loadError}</div>
      )}

      {data && t && (
        <>
          <div className="pl-card">
            <div className="pl-kpis">
              <div className="pl-kpi"><div className="pl-kpi-l">Visitors</div><div className="pl-kpi-v">{t.visitors.toLocaleString("en-US")}</div><div className="pl-kpi-s">unique, bots excluded</div></div>
              <div className="pl-kpi"><div className="pl-kpi-l">Signups</div><div className="pl-kpi-v">{t.signups}</div><div className="pl-kpi-s">{pctLabel(ratio(t.signups, t.visitors))} of visitors</div></div>
              <div className="pl-kpi"><div className="pl-kpi-l">Leads</div><div className="pl-kpi-v">{t.leads}</div><div className="pl-kpi-s">email-only, from /try</div></div>
              <div className="pl-kpi"><div className="pl-kpi-l">Paid</div><div className="pl-kpi-v" style={{ color: "#22C55E" }}>{t.paid}</div><div className="pl-kpi-s">{pctLabel(ratio(t.paid, t.signups))} of signups</div></div>
              <div className="pl-kpi"><div className="pl-kpi-l">Checkout → paid</div><div className="pl-kpi-v">{pctLabel(ratio(t.paid, t.checkoutStarted))}</div><div className="pl-kpi-s">{t.checkoutStarted} started</div></div>
              <div className="pl-kpi"><div className="pl-kpi-l">Revenue</div><div className="pl-kpi-v">{dollars(data.totals.revenueCents)}</div><div className="pl-kpi-s">{t.renewals} renewals · {t.churned} churned</div></div>
            </div>
          </div>

          <div className="pl-grid">
            <div className="pl-card">
              <div className="pl-card-h"><span>Funnel</span><span>step-to-step conversion</span></div>
              <ol className="pl-funnel">
                {funnel.map((step) => (
                  <li key={step.key} className="pl-step">
                    <span className="pl-step-name">{step.label}</span>
                    <span className="pl-step-val">{step.value.toLocaleString("en-US")}</span>
                    <span className="pl-step-bar" aria-hidden><i style={{ width: `${Math.max(step.value > 0 ? 2 : 0, (step.value / maxStep) * 100)}%` }} /></span>
                    {step.key !== "visitors" ? (
                      <span className="pl-step-conv"><b>{pctLabel(step.fromPrev)}</b> from previous step</span>
                    ) : (
                      <span className="pl-step-conv">top of funnel</span>
                    )}
                  </li>
                ))}
              </ol>
            </div>

            <div className="pl-card">
              <div className="pl-card-h"><span>By source</span><span>count · % from previous step</span></div>
              {data.sources.length === 0 ? (
                <div style={{ padding: 16, fontSize: 12.5, color: "var(--ca-text3)" }}>No activity in this range yet.</div>
              ) : (
                <SourceTable data={data} />
              )}
            </div>
          </div>

          <p className="pl-note">
            Source = utm_source, else facebook (ad click id), else the internal <code>from</code> tag, else referrer domain, else direct.
            Visitors and free results use the visit&apos;s own source; signups onward use the source saved on the user at signup
            (&quot;unattributed&quot; = signed up before attribution was recorded). Paid, renewals, churn and revenue are per account; revenue is
            Stripe invoices paid in the range. Steps are counted independently within the range, not as a single cohort.
          </p>
        </>
      )}
    </div>
  );
}
