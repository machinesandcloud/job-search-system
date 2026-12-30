import Link from "next/link";
import { COACHING_ADMIN_STYLES, fmtCentral } from "@/lib/coaching/admin-format";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import { demoInbox, loadInbox, type InboxRow } from "@/lib/coaching/admin-data";
import { CoachingTabs, DueBadge } from "@/components/coaching/admin-coaching";

export const dynamic = "force-dynamic";

export default async function CoachingInboxPage({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  await requireCoachAdminSession();
  const params = await searchParams;
  // Sample data only outside production, for local layout checks without a database.
  const demo = process.env.NODE_ENV !== "production" && params.demo === "1";

  let rows: InboxRow[] = [];
  let loadError: string | null = null;
  if (demo) rows = demoInbox();
  else {
    try {
      rows = await loadInbox();
    } catch (error) {
      console.error("[coach-admin/coaching] inbox load failed", error);
      loadError = "Coaching inbox could not be loaded. If this is a fresh deploy, check that the human-coaching migration ran.";
    }
  }
  const waiting = rows.filter((r) => r.awaiting);
  const overdue = waiting.filter((r) => r.overdue).length;
  const q = demo ? "?demo=1" : "";

  return (
    <div className="cc-wrap">
      <style dangerouslySetInnerHTML={{ __html: COACHING_ADMIN_STYLES }} />
      <div className="cc-head">
        <div>
          <h1 className="cc-h1">Coaching inbox</h1>
          <p className="cc-sub">
            {waiting.length} waiting{overdue ? ` · ${overdue} overdue` : ""} · sorted by reply deadline (business days, US Central){demo ? " · sample data" : ""}
          </p>
        </div>
        <CoachingTabs demo={demo} />
      </div>
      {loadError ? <div className="cc-card" style={{ padding: 14, fontSize: 13, color: "#B45309" }}>{loadError}</div> : null}
      <div className="cc-card">
        <div className="cc-card-h"><span>Member threads</span><span>Growth: 1 business day · Executive: same day before 2pm CT</span></div>
        {rows.length === 0 && !loadError ? (
          <p className="cc-help" style={{ padding: 14 }}>No member messages yet.</p>
        ) : (
          <ul className="cc-list">
            {rows.map((r) => (
              <li key={r.threadId}>
                <Link className="cc-row" href={`/coach-admin/coaching/${r.threadId}${q}`}>
                  <div className="cc-row-top">
                    <div style={{ minWidth: 0 }}>
                      <div className="cc-name">{r.memberName} <span style={{ fontWeight: 500, color: "var(--ca-text3)" }}>· {r.planName}</span></div>
                      <div className="cc-meta">{r.email} · last message {fmtCentral(r.lastMessageAt)}</div>
                    </div>
                    <DueBadge awaiting={r.awaiting} overdue={r.overdue} replyDueAt={r.replyDueAt} priority={r.priority} />
                  </div>
                  <div className="cc-ex">{r.lastFrom === "coach" ? "You: " : ""}{r.lastExcerpt}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
