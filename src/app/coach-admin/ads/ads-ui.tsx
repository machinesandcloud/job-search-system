import Link from "next/link";
import { DEVICES, LANDING_PAGES, REPORT_RANGES, SOURCES, type ReportFilters } from "@/lib/ads-report";

export const ADS_STYLES = `
.ad-wrap{display:flex;flex-direction:column;gap:14px;min-width:0}
.ad-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px}
.ad-h1{font-size:17px;font-weight:700;color:var(--ca-text);letter-spacing:-.02em;margin:0}
.ad-sub{font-size:12px;color:var(--ca-text3);margin:2px 0 0}
.ad-tabs{display:flex;gap:4px;border-bottom:1px solid var(--ca-bd);overflow-x:auto;-webkit-overflow-scrolling:touch}
.ad-tabs a{padding:9px 12px;font-size:13px;font-weight:600;color:var(--ca-text3);text-decoration:none;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}
.ad-tabs a[aria-current="page"]{color:var(--ca-text);border-bottom-color:#2563EB}
.ad-filters{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center}
.ad-pills{display:inline-flex;border:1px solid var(--ca-bd);border-radius:9px;overflow:hidden;background:var(--ca-card);max-width:100%;overflow-x:auto}
.ad-pills a{padding:7px 11px;font-size:12px;font-weight:600;color:var(--ca-text2);text-decoration:none;white-space:nowrap;min-height:20px;display:flex;align-items:center}
.ad-pills a+a{border-left:1px solid var(--ca-bd)}
.ad-pills a[aria-current="true"]{background:#2563EB;color:#fff}
.ad-flabel{font-size:10.5px;font-weight:700;color:var(--ca-text3);text-transform:uppercase;letter-spacing:.07em;margin-right:-4px}
.ad-card{border-radius:10px;border:1px solid var(--ca-bd);background:var(--ca-card);overflow:hidden;min-width:0}
.ad-card-h{padding:10px 14px;border-bottom:1px solid var(--ca-bd);background:var(--ca-raise);display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}
.ad-card-h b{font-size:12.5px;font-weight:700;color:var(--ca-text)}
.ad-card-h span{font-size:11px;color:var(--ca-text3)}
.ad-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.ad-kpi{padding:12px 14px;border-top:1px solid var(--ca-bd);border-left:1px solid var(--ca-bd);margin:-1px 0 0 -1px;min-width:0}
.ad-kpi-l{font-size:10px;font-weight:700;color:var(--ca-text3);text-transform:uppercase;letter-spacing:.07em;margin-bottom:5px}
.ad-kpi-v{font-size:20px;font-weight:700;color:var(--ca-text);letter-spacing:-.03em;line-height:1;font-variant-numeric:tabular-nums}
.ad-kpi-s{font-size:11px;color:var(--ca-text3);margin-top:4px}
.ad-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.ad-table{border-collapse:collapse;width:100%;font-size:12.5px}
.ad-table th{background:var(--ca-raise);font-size:10px;font-weight:700;color:var(--ca-text3);text-transform:uppercase;letter-spacing:.05em;text-align:right;padding:8px 9px;border-bottom:1px solid var(--ca-bd);white-space:nowrap}
.ad-table th a{color:inherit;text-decoration:none}
.ad-table th a[aria-current="true"]{color:#2563EB}
.ad-table td{padding:8px 9px;border-bottom:1px solid var(--ca-bd);text-align:right;color:var(--ca-text);font-variant-numeric:tabular-nums;white-space:nowrap;vertical-align:top}
.ad-table th:first-child,.ad-table td:first-child{text-align:left;position:sticky;left:0;background:var(--ca-card);z-index:1;max-width:190px;overflow:hidden;text-overflow:ellipsis}
.ad-table th:first-child{background:var(--ca-raise)}
.ad-table tr.ad-camp td{font-weight:700;background:var(--ca-raise)}
.ad-table tr.ad-total td{font-weight:700;background:var(--ca-raise);border-top:2px solid var(--ca-bd)}
.ad-table tr.ad-child td:first-child{padding-left:20px;font-weight:500}
.ad-table td.ad-worst{background:rgba(239,68,68,.12);box-shadow:inset 0 0 0 1px rgba(239,68,68,.45)}
.ad-table td.ad-worst .ad-c{color:#DC2626;font-weight:700}
.ad-c{display:block;font-size:10.5px;color:var(--ca-text3);font-weight:500}
.ad-left{text-align:left!important}
.ad-list{list-style:none;margin:0;padding:0}
.ad-list li{padding:10px 14px;border-top:1px solid var(--ca-bd);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;align-items:center}
.ad-list li:first-child{border-top:none}
.ad-name{font-size:13px;font-weight:600;color:var(--ca-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ad-val{font-size:12.5px;font-weight:700;color:var(--ca-text);font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.ad-meta{grid-column:1 / -1;font-size:11.5px;color:var(--ca-text3)}
.ad-meta b{color:#DC2626}
.ad-bar{grid-column:1 / -1;height:6px;border-radius:99px;background:var(--ca-raise);overflow:hidden}
.ad-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#2563EB,#60A5FA)}
.ad-bar.bad i{background:linear-gradient(90deg,#DC2626,#F87171)}
.ad-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.ad-note{font-size:11.5px;color:var(--ca-text3);line-height:1.55;margin:0}
.ad-empty{padding:16px;font-size:12.5px;color:var(--ca-text3)}
.ad-chip{display:inline-block;font-size:10px;font-weight:700;padding:1px 6px;border-radius:99px;border:1px solid var(--ca-bd);color:var(--ca-text3);margin-left:6px;vertical-align:1px}
.ad-good{color:#16A34A!important}.ad-warn{color:#D97706!important}.ad-poor{color:#DC2626!important}
.ad-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
@media (min-width:900px){
  .ad-kpis{grid-template-columns:repeat(8,minmax(0,1fr))}
  .ad-grid.two{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ad-grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
}
`;

export function pct(r: number | null | undefined): string {
  if (r === null || r === undefined || !Number.isFinite(r)) return "—";
  const v = r * 100;
  return `${v < 10 && v !== Math.round(v) ? v.toFixed(1) : Math.round(v)}%`;
}

export function dollars(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
}

export function secs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export function num(n: number): string {
  return n.toLocaleString("en-US");
}

type Base = "ads" | "landing" | "friction";

export function filterHref(path: string, f: ReportFilters, demo: boolean, over: Partial<ReportFilters> & { sort?: string; dir?: string } = {}) {
  const merged = { ...f, ...over };
  const q = new URLSearchParams();
  q.set("range", merged.range);
  if (merged.device !== "all") q.set("device", merged.device);
  if (merged.source !== "meta") q.set("source", merged.source);
  if (merged.landing !== "all" && path === "/coach-admin/ads") q.set("landing", merged.landing);
  if (over.sort) q.set("sort", over.sort);
  if (over.dir) q.set("dir", over.dir);
  if (demo) q.set("demo", "1");
  return `${path}?${q.toString()}`;
}

export function ReportHeader({ active, title, subtitle, filters, demo }: { active: Base | `landing:${string}`; title: string; subtitle: string; filters: ReportFilters; demo: boolean }) {
  const isLanding = active.startsWith("landing");
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: ADS_STYLES }} />
      <div className="ad-head">
        <div>
          <h1 className="ad-h1">{title}</h1>
          <p className="ad-sub">{subtitle}{demo ? " · sample data" : ""}</p>
        </div>
      </div>
      <nav className="ad-tabs" aria-label="Ads reports">
        <Link href={filterHref("/coach-admin/ads", filters, demo)} aria-current={active === "ads" ? "page" : undefined}>Ads</Link>
        {LANDING_PAGES.map((lp) => (
          <Link key={lp.slug} href={filterHref(`/coach-admin/ads/landing/${lp.slug}`, filters, demo)} aria-current={active === `landing:${lp.slug}` ? "page" : undefined}>
            {lp.label}
          </Link>
        ))}
        <Link href={filterHref("/coach-admin/ads/friction", filters, demo)} aria-current={active === "friction" ? "page" : undefined}>Friction</Link>
      </nav>
      <FilterBar path={isLanding ? `/coach-admin/ads/landing/${active.split(":")[1]}` : active === "friction" ? "/coach-admin/ads/friction" : "/coach-admin/ads"} filters={filters} demo={demo} />
    </>
  );
}

const RANGE_LABEL: Record<string, string> = { today: "Today", "7d": "7 days", "30d": "30 days" };
const SOURCE_LABEL: Record<string, string> = { meta: "Meta ads", all: "All traffic" };

function FilterBar({ path, filters, demo }: { path: string; filters: ReportFilters; demo: boolean }) {
  return (
    <div className="ad-filters">
      <div className="ad-pills" role="group" aria-label="Date range">
        {REPORT_RANGES.map((r) => (
          <Link key={r} href={filterHref(path, filters, demo, { range: r })} aria-current={filters.range === r ? "true" : undefined}>{RANGE_LABEL[r]}</Link>
        ))}
      </div>
      <div className="ad-pills" role="group" aria-label="Device">
        {DEVICES.map((d) => (
          <Link key={d} href={filterHref(path, filters, demo, { device: d })} aria-current={filters.device === d ? "true" : undefined}>{d === "all" ? "All devices" : d[0].toUpperCase() + d.slice(1)}</Link>
        ))}
      </div>
      <div className="ad-pills" role="group" aria-label="Traffic">
        {SOURCES.map((s) => (
          <Link key={s} href={filterHref(path, filters, demo, { source: s })} aria-current={filters.source === s ? "true" : undefined}>{SOURCE_LABEL[s]}</Link>
        ))}
      </div>
    </div>
  );
}

export function vitalClass(metric: "lcp" | "inp" | "cls" | "ttfb", v: number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const t = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], ttfb: [800, 1800] }[metric];
  return v <= t[0] ? "ad-good" : v <= t[1] ? "ad-warn" : "ad-poor";
}

export function fmtVital(metric: "lcp" | "inp" | "cls" | "ttfb", v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (metric === "cls") return v.toFixed(2);
  if (metric === "lcp") return `${(v / 1000).toFixed(2)}s`;
  return `${Math.round(v)}ms`;
}
