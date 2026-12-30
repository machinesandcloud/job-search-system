import Link from "next/link";
import { COACHING_ADMIN_STYLES, fmtCentral } from "@/lib/coaching/admin-format";
import { notFound } from "next/navigation";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import { demoThread, loadAdminThread } from "@/lib/coaching/admin-data";
import { COACH_REVIEW_CAP_PER_MONTH, REVIEW_KIND_LABEL, type ReviewKind } from "@/lib/coaching/entitlements";
import { CoachReplyComposer, CoachingTabs, DueBadge, ReviewActions } from "@/components/coaching/admin-coaching";

export const dynamic = "force-dynamic";

export default async function CoachingThreadPage({ params, searchParams }: { params: Promise<{ threadId: string }>; searchParams: Promise<{ demo?: string }> }) {
  await requireCoachAdminSession();
  const { threadId } = await params;
  const sp = await searchParams;
  const demo = process.env.NODE_ENV !== "production" && sp.demo === "1";
  const thread = demo ? demoThread() : await loadAdminThread(threadId);
  if (!thread) notFound();

  return (
    <div className="cc-wrap">
      <style dangerouslySetInnerHTML={{ __html: COACHING_ADMIN_STYLES }} />
      <div className="cc-head">
        <div style={{ minWidth: 0 }}>
          <Link href={`/coach-admin/coaching${demo ? "?demo=1" : ""}`} style={{ fontSize: 12, color: "var(--ca-text3)", textDecoration: "none" }}>← Inbox</Link>
          <h1 className="cc-h1" style={{ marginTop: 4 }}>{thread.memberName}</h1>
          <p className="cc-sub">{thread.email} · {thread.planName} · reviews this month: {thread.reviewsUsedThisMonth} of {COACH_REVIEW_CAP_PER_MONTH}{demo ? " · sample data" : ""}</p>
        </div>
        <CoachingTabs demo={demo} />
      </div>
      <div className="cc-card">
        <div className="cc-card-h">
          <DueBadge awaiting={thread.awaiting} overdue={thread.overdue} replyDueAt={thread.replyDueAt} priority={thread.priority} />
          <span>{thread.messages.length} messages</span>
        </div>
        <div className="cc-msgs">
          {thread.messages.map((m) => (
            <div key={m.id} className={`cc-msg ${m.authorType === "coach" ? "coach" : ""}`}>
              <div className="cc-msg-h">
                <strong style={{ color: "var(--ca-text)" }}>{m.authorType === "coach" ? `Coach (${m.authorEmail || "team"})` : "Member"}</strong>
                <span>{fmtCentral(m.createdAt)}</span>
                {m.reviewKind ? <span className="cc-badge cc-b-pri">Review: {REVIEW_KIND_LABEL[m.reviewKind as ReviewKind] || m.reviewKind}</span> : null}
                {m.reviewStatus === "requested" ? <span className="cc-badge cc-b-due">requested</span> : null}
                {m.reviewStatus === "declined" ? <span className="cc-badge cc-b-mute">not counted</span> : null}
              </div>
              <div className="cc-msg-b">{m.body}</div>
              {m.authorType === "member" ? <ReviewActions messageId={m.id} reviewKind={m.reviewKind} reviewStatus={m.reviewStatus} demo={demo} /> : null}
            </div>
          ))}
        </div>
        <CoachReplyComposer threadId={thread.threadId} demo={demo} />
      </div>
    </div>
  );
}
