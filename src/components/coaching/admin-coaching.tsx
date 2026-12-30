"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { REVIEW_KIND_LABEL, REVIEW_KINDS, formatUsd, type ReviewKind } from "@/lib/coaching/entitlements";
import { fmtCentral } from "@/lib/coaching/admin-format";

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, error: typeof data.error === "string" ? data.error : null, data };
}


const TABS = [
  { href: "/coach-admin/coaching", label: "Inbox" },
  { href: "/coach-admin/coaching/bookings", label: "Bookings" },
  { href: "/coach-admin/coaching/settings", label: "Availability" },
];

export function CoachingTabs({ demo }: { demo?: boolean }) {
  const pathname = usePathname();
  const current = TABS.find((t) => t.href !== "/coach-admin/coaching" && pathname.startsWith(t.href))?.href || "/coach-admin/coaching";
  return (
    <nav className="cc-tabs" aria-label="Coaching sections">
      {TABS.map((t) => (
        <Link key={t.href} href={`${t.href}${demo ? "?demo=1" : ""}`} aria-current={t.href === current ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function DueBadge({ awaiting, overdue, replyDueAt, priority }: { awaiting: boolean; overdue: boolean; replyDueAt: string | null; priority: boolean }) {
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {priority ? <span className="cc-badge cc-b-pri">Priority</span> : null}
      {awaiting ? (
        overdue ? (
          <span className="cc-badge cc-b-over">Overdue · was due {replyDueAt ? fmtCentral(replyDueAt) : ""}</span>
        ) : (
          <span className="cc-badge cc-b-due">Due {replyDueAt ? fmtCentral(replyDueAt) : ""}</span>
        )
      ) : (
        <span className="cc-badge cc-b-ok">Answered</span>
      )}
    </span>
  );
}

export function CoachReplyComposer({ threadId, demo }: { threadId: string; demo?: boolean }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send() {
    if (!body.trim() || busy) return;
    if (demo) {
      setSent(true);
      setBody("");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await postJson(`/api/coach-admin/coaching/threads/${threadId}`, { body });
    setBusy(false);
    if (!res.ok) return setError(res.error || "Could not send.");
    setBody("");
    setSent(true);
    router.refresh();
  }

  return (
    <div className="cc-form">
      <label htmlFor="coach-reply" style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ca-text)" }}>Your reply</label>
      <textarea id="coach-reply" className="cc-ta" value={body} onChange={(e) => { setBody(e.target.value); setSent(false); }} placeholder="Write your reply to the member…" />
      <p className="cc-help">Sent exactly as written, shown to the member as &ldquo;Your Zari coach&rdquo;, and emailed to them. Write it yourself; don&apos;t paste AI output unedited.</p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="cc-btn cc-btn-p" disabled={busy || !body.trim()} onClick={send}>{busy ? "Sending…" : "Send reply"}</button>
        {sent ? <span style={{ fontSize: 12.5, color: "#16A34A", fontWeight: 600 }}>{demo ? "Sample mode: not sent" : "Sent"}</span> : null}
      </div>
      {error ? <p className="cc-err" role="alert">{error}</p> : null}
    </div>
  );
}

export function ReviewActions({ messageId, reviewKind, reviewStatus, demo }: { messageId: string; reviewKind: string | null; reviewStatus: string | null; demo?: boolean }) {
  const router = useRouter();
  const [kind, setKind] = useState<ReviewKind>((REVIEW_KINDS as readonly string[]).includes(reviewKind || "") ? (reviewKind as ReviewKind) : "resume");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: "used" | "declined") {
    if (demo) return;
    setBusy(true);
    setError(null);
    const res = await postJson(`/api/coach-admin/coaching/reviews/${messageId}`, { action, kind });
    setBusy(false);
    if (!res.ok) return setError(res.error || "Failed.");
    router.refresh();
  }

  if (reviewStatus === "used") return <div className="cc-actions"><span className="cc-badge cc-b-ok">Review counted</span></div>;
  return (
    <div className="cc-actions" style={{ alignItems: "center" }}>
      <select className="cc-sel" style={{ width: "auto", minHeight: 36, padding: "4px 8px", fontSize: 12.5 }} value={kind} onChange={(e) => setKind(e.target.value as ReviewKind)} aria-label="Review type">
        {REVIEW_KINDS.map((k) => <option key={k} value={k}>{REVIEW_KIND_LABEL[k]}</option>)}
      </select>
      <button type="button" className="cc-btn" disabled={busy} onClick={() => act("used")}>Mark review used</button>
      {reviewStatus === "requested" ? <button type="button" className="cc-btn" disabled={busy} onClick={() => act("declined")}>Not a review</button> : null}
      {error ? <span className="cc-err">{error}</span> : null}
    </div>
  );
}

export type BookingRowProps = {
  id: string;
  memberName: string;
  email: string;
  startsAt: string;
  durationMinutes: number;
  kind: string;
  status: string;
  priceCents: number;
  planAtBooking: string | null;
  meetingUrl: string | null;
  memberNote: string | null;
  refundStatus: string;
  refundNote: string | null;
  canceledBy: string | null;
  isPast: boolean;
};

export function BookingAdminRow({ b, demo }: { b: BookingRowProps; demo?: boolean }) {
  const router = useRouter();
  const [link, setLink] = useState(b.meetingUrl || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const past = b.isPast;

  async function act(payload: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    if (demo) return;
    setBusy(true);
    setError(null);
    const res = await postJson(`/api/coach-admin/coaching/bookings/${b.id}`, payload);
    setBusy(false);
    if (!res.ok) return setError(res.error || "Failed.");
    router.refresh();
  }

  const statusBadge =
    b.status === "confirmed" ? "cc-b-ok" : b.status === "paid" ? "cc-b-over" : b.status === "canceled" || b.status === "no_show" ? "cc-b-mute" : "cc-b-due";

  return (
    <li className="cc-row" style={{ cursor: "default" }}>
      <div className="cc-row-top">
        <div style={{ minWidth: 0 }}>
          <div className="cc-name">{fmtCentral(b.startsAt)}</div>
          <div className="cc-meta">{b.memberName} · {b.email}</div>
          <div className="cc-meta">
            {b.durationMinutes} min · {b.kind === "included" ? "Included (Executive)" : `${formatUsd(b.priceCents)} paid`}{b.planAtBooking ? ` · ${b.planAtBooking}` : ""}
          </div>
        </div>
        <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
          <span className={`cc-badge ${statusBadge}`}>{b.status === "paid" ? "Paid · needs time" : b.status.replace("_", "-")}</span>
          {b.refundStatus === "requested" ? <span className="cc-badge cc-b-over">Refund due</span> : null}
          {b.refundStatus === "issued" ? <span className="cc-badge cc-b-mute">Refunded</span> : null}
        </span>
      </div>
      {b.memberNote ? <div className="cc-ex">Member: {b.memberNote}</div> : null}
      {b.refundNote ? <div className="cc-meta">Refund note: {b.refundNote}</div> : null}
      {b.status === "confirmed" ? (
        <div className="cc-actions" style={{ alignItems: "center" }}>
          <input className="cc-input" style={{ flex: "1 1 220px", minHeight: 36, fontSize: 13 }} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://meet.google.com/…" aria-label="Meeting link" />
          <button type="button" className="cc-btn" disabled={busy} onClick={() => act({ action: "meeting_link", meetingUrl: link })}>{b.meetingUrl ? "Update link" : "Add meeting link"}</button>
        </div>
      ) : null}
      <div className="cc-actions">
        {b.status === "confirmed" && past ? (
          <>
            <button type="button" className="cc-btn" disabled={busy} onClick={() => act({ action: "complete" })}>Completed</button>
            <button type="button" className="cc-btn" disabled={busy} onClick={() => act({ action: "no_show" })}>No-show</button>
          </>
        ) : null}
        {["confirmed", "paid"].includes(b.status) ? (
          <button type="button" className="cc-btn cc-btn-d" disabled={busy} onClick={() => act({ action: "cancel" }, b.kind === "paid" ? "Cancel this session? It will be marked refund due; issue the refund in Stripe." : "Cancel this session?")}>Cancel session</button>
        ) : null}
        {b.refundStatus === "requested" ? (
          <>
            <button type="button" className="cc-btn" disabled={busy} onClick={() => act({ action: "refund_issued", note: window.prompt("Refund note (e.g. Stripe refund id)") || "" })}>Mark refund issued</button>
            <button type="button" className="cc-btn" disabled={busy} onClick={() => act({ action: "refund_not_eligible", note: window.prompt("Why not eligible?") || "" })}>Not eligible</button>
          </>
        ) : null}
      </div>
      {error ? <p className="cc-err" role="alert">{error}</p> : null}
    </li>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function toHHMM(m: number) {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function fromHHMM(v: string) {
  const [h, m] = v.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function CoachingSettingsEditor({
  initial,
  demo,
}: {
  initial: { weeklyCap: number; bio: string; windows: Array<{ weekday: number; startMinute: number; endMinute: number; active: boolean }> };
  demo?: boolean;
}) {
  const router = useRouter();
  const [weeklyCap, setWeeklyCap] = useState(String(initial.weeklyCap));
  const [bio, setBio] = useState(initial.bio);
  const [windows, setWindows] = useState(initial.windows);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    if (demo) return setMsg({ ok: true, text: "Sample mode: not saved." });
    setBusy(true);
    setMsg(null);
    const res = await postJson("/api/coach-admin/coaching/settings", { weeklyCap: Number(weeklyCap), bio, windows });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.error || "Could not save." });
    setMsg({ ok: true, text: "Saved." });
    router.refresh();
  }

  const update = (i: number, patch: Partial<(typeof windows)[number]>) => setWindows((ws) => ws.map((w, j) => (j === i ? { ...w, ...patch } : w)));

  return (
    <div className="cc-grid">
      <div className="cc-card">
        <div className="cc-card-h"><span>Weekly availability (US Central)</span><span>each slot = 45-min session + 15-min buffer</span></div>
        {windows.length === 0 ? <p className="cc-help" style={{ padding: "12px 14px" }}>No windows yet. Members see &ldquo;Session times are not open yet.&rdquo;</p> : null}
        {windows.map((w, i) => (
          <div className="cc-win" key={i}>
            <select className="cc-sel" value={w.weekday} onChange={(e) => update(i, { weekday: Number(e.target.value) })} aria-label="Weekday">
              {WEEKDAYS.map((d, n) => <option key={d} value={n}>{d}</option>)}
            </select>
            <input className="cc-input" type="time" step={900} value={toHHMM(w.startMinute)} onChange={(e) => update(i, { startMinute: fromHHMM(e.target.value) })} aria-label="Start" />
            <input className="cc-input" type="time" step={900} value={toHHMM(w.endMinute)} onChange={(e) => update(i, { endMinute: fromHHMM(e.target.value) })} aria-label="End" />
            <button type="button" className="cc-btn cc-btn-d" onClick={() => setWindows((ws) => ws.filter((_, j) => j !== i))} aria-label="Remove window">Remove</button>
          </div>
        ))}
        <div className="cc-form">
          <button type="button" className="cc-btn" style={{ alignSelf: "flex-start" }} onClick={() => setWindows((ws) => [...ws, { weekday: 2, startMinute: 9 * 60, endMinute: 12 * 60, active: true }])}>Add window</button>
          <p className="cc-help">Members book 24 hours to 4 weeks ahead and see times in their own time zone. Unpaid checkouts hold a slot for 30 minutes.</p>
        </div>
      </div>
      <div className="cc-card">
        <div className="cc-card-h"><span>Capacity and coach bio</span><span>admin only</span></div>
        <div className="cc-form" style={{ borderTop: "none" }}>
          <label htmlFor="cap" style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ca-text)" }}>Sessions per week (hard cap)</label>
          <input id="cap" className="cc-input" type="number" min={0} max={100} value={weeklyCap} onChange={(e) => setWeeklyCap(e.target.value)} />
          <p className="cc-help">Counts paid, included and held sessions, Monday to Sunday US Central. When reached, members see &ldquo;This week is full&rdquo; and the next opening.</p>
          <label htmlFor="bio" style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ca-text)", marginTop: 6 }}>Coach bio (optional)</label>
          <textarea id="bio" className="cc-ta" value={bio} maxLength={1200} onChange={(e) => setBio(e.target.value)} placeholder="Leave empty to hide. Only factual, verifiable details." />
          <p className="cc-help">Shown on the member Coach page when filled in. Hidden when empty. No invented credentials or outcome claims.</p>
          <button type="button" className="cc-btn cc-btn-p" style={{ alignSelf: "flex-start", marginTop: 6 }} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save availability and settings"}</button>
          {msg ? <p className={msg.ok ? "cc-help" : "cc-err"} role="status" style={msg.ok ? { color: "#16A34A", fontWeight: 600 } : undefined}>{msg.text}</p> : null}
        </div>
      </div>
    </div>
  );
}
