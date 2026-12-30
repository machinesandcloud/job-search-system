"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { UpgradePaywallModal, type UpgradeNotice } from "@/components/upgrade-paywall-modal";
import type { CoachingBookingView, CoachingPageData } from "@/lib/coaching/page-data";
import { REVIEW_KIND_LABEL, REVIEW_KINDS, formatUsd, type ReviewKind } from "@/lib/coaching/entitlements";

const CENTRAL = "America/Chicago";

const noopSubscribe = () => () => {};

function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || CENTRAL;
  } catch {
    return CENTRAL;
  }
}

/** Browser time zone on the client; US Central during server render (no hydration mismatch). */
function useViewerTimeZone() {
  return useSyncExternalStore(noopSubscribe, browserTimeZone, () => CENTRAL);
}

function fmt(iso: string, tz: string, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts }).format(new Date(iso));
}

function dayKey(iso: string, tz: string) {
  return fmt(iso, tz, { year: "numeric", month: "2-digit", day: "2-digit" });
}

function periodKeyCentral(iso: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: CENTRAL, year: "numeric", month: "2-digit" }).formatToParts(new Date(iso));
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

function whenLong(iso: string, tz: string) {
  return fmt(iso, tz, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

const card = "rounded-2xl border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6";
const sectionTitle = "text-[17px] font-extrabold tracking-[-0.02em] text-[var(--ink)]";
const primaryBtn =
  "inline-flex min-h-[46px] items-center justify-center rounded-xl bg-[#2563EB] px-5 text-[14.5px] font-bold text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-60";
const ghostBtn =
  "inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--border)] bg-white px-4 text-[13.5px] font-semibold text-[var(--ink)] transition hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-60";

function planLabel(planId: CoachingPageData["viewer"]["planId"]) {
  if (planId === "executive") return "Executive";
  if (planId === "growth") return "Growth";
  if (planId === "search") return "Search";
  return "Free account";
}

export function MemberCoaching({ data }: { data: CoachingPageData }) {
  const router = useRouter();
  const search = useSearchParams();
  const tz = useViewerTimeZone();
  const { entitlements } = data;
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(() => {
    const booked = search.get("booked");
    if (booked) {
      return data.bookings.upcoming.some((b) => b.id === booked)
        ? { tone: "ok", text: "Payment received. Your session is confirmed. The calendar invite is in your email." }
        : { tone: "ok", text: "Payment received. Confirming your booking…" };
    }
    if (search.get("checkout") === "canceled") {
      return { tone: "warn", text: "Checkout canceled. That time has been released, so pick any open slot when you are ready." };
    }
    return null;
  });
  const [upgrade, setUpgrade] = useState<UpgradeNotice | null>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const bookRef = useRef<HTMLDivElement>(null);

  // Return from Stripe: confirm or release the hold.
  useEffect(() => {
    const booked = search.get("booked");
    const canceledCheckout = search.get("checkout") === "canceled" ? search.get("booking") : null;
    if (booked) {
      const found = data.bookings.upcoming.some((b) => b.id === booked);
      if (!found && !data.demo) {
        const t = window.setTimeout(() => router.refresh(), 3000);
        return () => window.clearTimeout(t);
      }
    } else if (canceledCheckout) {
      if (!data.demo) void postJson(`/api/coaching/bookings/${canceledCheckout}`, { action: "release" }).then(() => router.refresh());
    }
    return undefined;
  }, [search, data.bookings.upcoming, data.demo, router]);

  const startReschedule = (id: string) => {
    setRescheduleId(id);
    bookRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="min-h-screen bg-[#F7F8FC] text-[var(--ink)]" style={{ fontFamily: "Inter, system-ui, sans-serif" }}>
      <header className="border-b border-[var(--border)] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link href="/dashboard" className="inline-flex min-h-[40px] items-center gap-2 text-[13.5px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5" aria-hidden><path d="M10 3L5 8l5 5" /></svg>
            Dashboard
          </Link>
          <span className="rounded-full bg-[#EEF2FF] px-3 py-1 text-[12px] font-bold text-[#2563EB]">{planLabel(data.viewer.planId)}</span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        <div className="mb-6 sm:mb-8">
          <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#2563EB]">Coach</p>
          <h1 className="mt-1 text-[26px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[32px]">Your Zari coach</h1>
          <p className="mt-2 max-w-2xl text-[14.5px] leading-6 text-[var(--muted)]">
            AI practice every day, a real coach when it matters. Messages and 1:1 sessions here are handled by a person on the Zari coaching team.
          </p>
          {data.demo ? <p className="mt-3 inline-block rounded-lg bg-amber-50 px-3 py-1.5 text-[12.5px] font-semibold text-amber-800">Sample data (local preview only). Nothing is saved.</p> : null}
        </div>

        {notice ? (
          <div role="status" className={`mb-5 rounded-xl border px-4 py-3 text-[14px] font-medium ${notice.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
            {notice.text}
          </div>
        ) : null}

        {data.coachBio ? (
          <div role="region" className={`${card} mb-5`} aria-label="About your coach">
            <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-[var(--muted)]">About your coach</p>
            <p className="mt-2 whitespace-pre-line text-[14.5px] leading-6 text-[var(--ink)]">{data.coachBio}</p>
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
            {entitlements.canMessageCoach ? (
              <MessagesCard data={data} tz={tz} onNotice={setNotice} />
            ) : (
              <LockedMessagesCard data={data} onUpgrade={() => setUpgrade({
                requiredPlanId: "growth",
                title: "Message a real coach",
                body: "Growth adds coach messages: send a question or a resume, LinkedIn section or interview answer, and a person on the Zari coaching team replies within 1 business day.",
                attempted: "Coach messages",
              })} />
            )}
            <UpcomingCard data={data} tz={tz} onNotice={setNotice} onReschedule={startReschedule} />
          </div>
          <div className="min-w-0" ref={bookRef}>
            <BookingCard
              data={data}
              tz={tz}
              rescheduleBooking={rescheduleId ? data.bookings.upcoming.find((b) => b.id === rescheduleId) ?? null : null}
              onCancelReschedule={() => setRescheduleId(null)}
              onNotice={setNotice}
              onUpgrade={() => setUpgrade({
                requiredPlanId: "executive",
                title: "A monthly 1:1 session, included",
                body: "Executive includes one 30-minute video session with your coach every month, priority replies, and member pricing on extra sessions.",
                attempted: "1:1 coaching",
              })}
            />
          </div>
        </div>

        <PolicyNote data={data} />
      </main>

      {upgrade ? <UpgradePaywallModal notice={upgrade} isPaid={Boolean(data.viewer.planId)} onClose={() => setUpgrade(null)} /> : null}
    </div>
  );
}

function ReplyPromise({ priority }: { priority: boolean }) {
  return (
    <p className="text-[13px] leading-5 text-[var(--muted)]">
      {priority
        ? "Priority replies: send before 2pm CT on a weekday and your coach replies the same day. Otherwise within 1 business day (Mon–Fri, US Central)."
        : "Your coach replies within 1 business day (Mon–Fri, US Central)."}
    </p>
  );
}

function MessagesCard({ data, tz, onNotice }: { data: CoachingPageData; tz: string; onNotice: (n: { tone: "ok" | "warn"; text: string }) => void }) {
  const router = useRouter();
  const [localMessages, setLocalMessages] = useState<CoachingPageData["thread"]["messages"]>([]);
  const messages = data.demo ? [...data.thread.messages, ...localMessages] : data.thread.messages;
  const [body, setBody] = useState("");
  const [reviewKind, setReviewKind] = useState<ReviewKind | "">("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dueAt, setDueAt] = useState(data.thread.awaiting ? data.thread.replyDueAt : null);
  const listRef = useRef<HTMLDivElement>(null);
  const { reviews, entitlements } = data;
  const remaining = reviews.remaining;

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  async function send() {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    if (data.demo) {
      setLocalMessages((m) => [...m, { id: `local-${m.length}`, authorType: "member", body: text, createdAt: new Date().toISOString(), reviewKind: reviewKind || null, reviewStatus: reviewKind ? "requested" : null }]);
      setBody("");
      setReviewKind("");
      setSending(false);
      onNotice({ tone: "warn", text: "Sample mode: message not sent." });
      return;
    }
    const { ok, data: res } = await postJson("/api/coaching/messages", { body: text, reviewKind: reviewKind || null });
    setSending(false);
    if (!ok) {
      setError(typeof res.error === "string" ? res.error : "Could not send. Try again.");
      return;
    }
    setBody("");
    setReviewKind("");
    if (typeof res.replyDueAt === "string") setDueAt(res.replyDueAt);
    router.refresh();
  }

  return (
    <div role="region" className={card} aria-labelledby="coach-messages-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="coach-messages-title" className={sectionTitle}>Coach messages</h2>
          <div className="mt-1"><ReplyPromise priority={entitlements.priorityReplies} /></div>
        </div>
        <div className="shrink-0 rounded-xl bg-[var(--brand-light)] px-3 py-2 text-center" aria-label="Coach reviews left this month">
          <div className="text-[15px] font-extrabold text-[#2563EB]">{remaining} of {reviews.cap}</div>
          <div className="text-[11px] font-semibold text-[#2563EB]/80">reviews left this month</div>
        </div>
      </div>

      {dueAt ? (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-[var(--ink)]">
          Waiting on your coach. Reply expected by <strong>{whenLong(dueAt, tz)}</strong>.
        </p>
      ) : null}

      <div ref={listRef} className="mt-4 space-y-3 lg:max-h-[520px] lg:overflow-y-auto lg:pr-1" aria-live="polite">
        {messages.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-6 text-center text-[13.5px] leading-6 text-[var(--muted)]">
            Ask anything about your search, or paste a resume section, LinkedIn section or interview answer and ask for a review.
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex ${m.authorType === "member" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 sm:max-w-[80%] ${m.authorType === "member" ? "rounded-br-md bg-[#2563EB] text-white" : "rounded-bl-md border border-[var(--border)] bg-slate-50 text-[var(--ink)]"}`}>
                <div className={`mb-1 text-[11.5px] font-semibold ${m.authorType === "member" ? "text-white/80" : "text-[var(--muted)]"}`}>
                  {m.authorType === "member" ? "You" : "Your Zari coach"} · {fmt(m.createdAt, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </div>
                <p className="whitespace-pre-wrap break-words text-[14px] leading-6">{m.body}</p>
                {m.reviewKind ? (
                  <div className={`mt-1.5 text-[11.5px] font-semibold ${m.authorType === "member" ? "text-white/85" : "text-[var(--muted)]"}`}>
                    Review: {REVIEW_KIND_LABEL[m.reviewKind as ReviewKind] || m.reviewKind}
                    {m.reviewStatus === "requested" ? " · requested" : m.reviewStatus === "used" ? " · counted" : m.reviewStatus === "declined" ? " · not counted" : ""}
                  </div>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="mt-4 border-t border-[var(--border)] pt-4">
        <label htmlFor="coach-message" className="sr-only">Message your coach</label>
        <textarea
          id="coach-message"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={4}
          maxLength={6000}
          placeholder="Write to your coach…"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-white px-3.5 py-3 text-[15px] leading-6 outline-none focus:border-[#2563EB]"
        />
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex min-w-0 items-center gap-2 text-[13.5px] text-[var(--ink)]">
            <span className="shrink-0 font-semibold">Ask for a review</span>
            <select
              value={reviewKind}
              onChange={(e) => setReviewKind(e.target.value as ReviewKind | "")}
              disabled={reviews.remaining <= 0}
              className="min-h-[42px] min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-white px-2.5 text-[14px] disabled:opacity-60 sm:flex-none"
            >
              <option value="">No, just a message</option>
              {REVIEW_KINDS.map((k) => (
                <option key={k} value={k}>{REVIEW_KIND_LABEL[k]}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={send} disabled={sending || !body.trim()} className={`${primaryBtn} w-full sm:w-auto`}>
            {sending ? "Sending…" : "Send to coach"}
          </button>
        </div>
        {reviews.remaining <= 0 ? <p className="mt-2 text-[12.5px] text-[var(--muted)]">You have used this month&apos;s reviews. Messages are still open, and reviews reset on the 1st.</p> : null}
        {error ? <p role="alert" className="mt-2 text-[13px] font-medium text-[#B45309]">{error}</p> : null}
      </div>
    </div>
  );
}

function LockedMessagesCard({ data, onUpgrade }: { data: CoachingPageData; onUpgrade: () => void }) {
  return (
    <div role="region" className={card} aria-labelledby="coach-locked-title">
      <h2 id="coach-locked-title" className={sectionTitle}>Message a real coach</h2>
      <p className="mt-2 text-[14px] leading-6 text-[var(--muted)]">
        {data.viewer.planId === "search" ? "Your Search plan covers AI practice. " : ""}
        Growth adds coach messages with a person on the Zari coaching team: written answers to your questions and up to 4 reviews a month of a resume, a LinkedIn section or a mock-interview answer. Replies within 1 business day.
      </p>
      <ul className="mt-4 space-y-2 text-[13.5px] text-[var(--ink)]">
        {["Growth ($99/mo): coach messages + 4 reviews a month", "Executive ($249/mo): adds a monthly 30-minute 1:1 session and priority replies", "Or book a single 45-minute session without upgrading"].map((t) => (
          <li key={t} className="flex gap-2"><span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB]" />{t}</li>
        ))}
      </ul>
      <button type="button" onClick={onUpgrade} className={`${primaryBtn} mt-5 w-full sm:w-auto`}>See Growth</button>
    </div>
  );
}

function groupSlots(slots: string[], tz: string) {
  const groups = new Map<string, string[]>();
  for (const s of slots) {
    const k = dayKey(s, tz);
    const list = groups.get(k) || [];
    list.push(s);
    groups.set(k, list);
  }
  return [...groups.values()];
}

function BookingCard({
  data,
  tz,
  rescheduleBooking,
  onCancelReschedule,
  onNotice,
  onUpgrade,
}: {
  data: CoachingPageData;
  tz: string;
  rescheduleBooking: CoachingBookingView | null;
  onCancelReschedule: () => void;
  onNotice: (n: { tone: "ok" | "warn"; text: string }) => void;
  onUpgrade: () => void;
}) {
  const router = useRouter();
  const { entitlements, availability } = data;
  const days = useMemo(() => groupSlots(availability.slots, tz), [availability.slots, tz]);
  const [dayIndex, setDayIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [modeChoice, setModeChoice] = useState<"included" | "paid" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const includedAvailableFor = (iso: string) =>
    entitlements.includedSessionsPerMonth > 0 && !data.includedUsedPeriods.includes(periodKeyCentral(iso));
  const canUseIncluded = selected ? includedAvailableFor(selected) : false;

  const mode: "included" | "paid" = !canUseIncluded || rescheduleBooking ? "paid" : modeChoice ?? "included";
  const setMode = setModeChoice;

  const day = days[Math.min(dayIndex, Math.max(0, days.length - 1))] || [];
  const price = formatUsd(entitlements.sessionPriceCents);

  async function submit() {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    if (data.demo) {
      setBusy(false);
      onNotice({ tone: "warn", text: "Sample mode: no booking made." });
      return;
    }
    if (rescheduleBooking) {
      const { ok, data: res } = await postJson(`/api/coaching/bookings/${rescheduleBooking.id}`, { action: "reschedule", startsAt: selected });
      setBusy(false);
      if (!ok) return setError(typeof res.error === "string" ? res.error : "Could not move the session.");
      onNotice({ tone: "ok", text: "Session moved. An updated calendar invite is on its way." });
      onCancelReschedule();
      setSelected(null);
      router.refresh();
      return;
    }
    const { ok, data: res } = await postJson("/api/coaching/bookings", {
      startsAt: selected,
      mode,
      note,
      timeZone: tz,
    });
    if (!ok) {
      setBusy(false);
      setError(typeof res.error === "string" ? res.error : "Could not book that time.");
      router.refresh();
      return;
    }
    if (typeof res.url === "string" && res.url) {
      window.location.assign(res.url);
      return;
    }
    setBusy(false);
    setSelected(null);
    setNote("");
    onNotice({ tone: "ok", text: "Booked. Your included session is confirmed. The calendar invite is in your email." });
    router.refresh();
  }

  return (
    <div role="region" className={`${card} lg:sticky lg:top-6`} aria-labelledby="book-title">
      <div className="flex items-start justify-between gap-3">
        <h2 id="book-title" className={sectionTitle}>{rescheduleBooking ? "Pick a new time" : "Book a 1:1 session"}</h2>
        {rescheduleBooking ? (
          <button type="button" onClick={onCancelReschedule} className="text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]">Cancel</button>
        ) : null}
      </div>
      {!rescheduleBooking ? (
        <div className="mt-1.5 space-y-1 text-[13.5px] leading-5 text-[var(--muted)]">
          <p>45-minute video session with your coach: <strong className="text-[var(--ink)]">{price}</strong>{entitlements.sessionPriceTier !== "standard" ? " member price" : ""}.</p>
          {entitlements.includedSessionsPerMonth > 0 ? (
            <p>Your Executive plan includes one 30-minute session each month (it does not roll over).</p>
          ) : entitlements.sessionPriceTier === "standard" ? (
            <p>
              Growth members pay {formatUsd(data.prices.growth)}, Executive members {formatUsd(data.prices.executive)} and get one session a month included.{" "}
              <button type="button" onClick={onUpgrade} className="font-semibold text-[#2563EB] underline-offset-2 hover:underline">Compare plans</button>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-1.5 text-[13.5px] text-[var(--muted)]">Currently {whenLong(rescheduleBooking.startsAt, tz)}.</p>
      )}

      {availability.currentWeekFull && availability.nextOpening ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] font-medium text-amber-900">
          This week is full. Next opening: {whenLong(availability.nextOpening, tz)}.
        </p>
      ) : null}

      {days.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-[var(--border)] px-3 py-5 text-center text-[13.5px] leading-6 text-[var(--muted)]">
          {availability.hasWindows ? "No open times in the next 4 weeks. New times open as the calendar moves forward." : "Session times are not open yet. Check back soon."}
        </p>
      ) : (
        <>
          <div className="-mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Choose a day">
            {days.map((list, i) => {
              const active = i === dayIndex;
              return (
                <button
                  key={list[0]}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => { setDayIndex(i); setSelected(null); }}
                  className={`flex min-h-[58px] min-w-[64px] shrink-0 flex-col items-center justify-center rounded-xl border px-2 text-center transition ${active ? "border-[#2563EB] bg-[#2563EB] text-white" : "border-[var(--border)] bg-white text-[var(--ink)] hover:border-[#2563EB]"}`}
                >
                  <span className={`text-[11px] font-bold uppercase ${active ? "text-white/85" : "text-[var(--muted)]"}`}>{fmt(list[0], tz, { weekday: "short" })}</span>
                  <span className="text-[16px] font-extrabold leading-tight">{fmt(list[0], tz, { day: "numeric" })}</span>
                  <span className={`text-[10.5px] ${active ? "text-white/80" : "text-[var(--muted)]"}`}>{fmt(list[0], tz, { month: "short" })}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {day.map((iso) => {
              const active = iso === selected;
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => { setSelected(iso); setModeChoice(null); }}
                  aria-pressed={active}
                  className={`min-h-[44px] rounded-xl border text-[14px] font-semibold transition ${active ? "border-[#2563EB] bg-[var(--brand-light)] text-[#1D4ED8]" : "border-[var(--border)] bg-white text-[var(--ink)] hover:border-[#2563EB]"}`}
                >
                  {fmt(iso, tz, { hour: "numeric", minute: "2-digit" })}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11.5px] text-[var(--muted)]">Times shown in your time zone ({fmt(day[0] || new Date().toISOString(), tz, { timeZoneName: "short" }).split(" ").pop()}).</p>
        </>
      )}

      {selected ? (
        <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          <p className="text-[14px] font-semibold text-[var(--ink)]">{whenLong(selected, tz)}</p>
          {!rescheduleBooking && entitlements.includedSessionsPerMonth > 0 ? (
            <fieldset className="space-y-2">
              <legend className="sr-only">Session type</legend>
              <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${mode === "included" ? "border-[#2563EB] bg-[var(--brand-light)]" : "border-[var(--border)]"} ${canUseIncluded ? "" : "opacity-60"}`}>
                <input type="radio" name="mode" className="mt-1" checked={mode === "included"} disabled={!canUseIncluded} onChange={() => setMode("included")} />
                <span className="text-[13.5px] leading-5">
                  <strong>Included 30-minute session</strong>
                  <br />
                  <span className="text-[var(--muted)]">{canUseIncluded ? "Uses this month's included session." : "Already used for this month."}</span>
                </span>
              </label>
              <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${mode === "paid" ? "border-[#2563EB] bg-[var(--brand-light)]" : "border-[var(--border)]"}`}>
                <input type="radio" name="mode" className="mt-1" checked={mode === "paid"} onChange={() => setMode("paid")} />
                <span className="text-[13.5px] leading-5">
                  <strong>Extra 45-minute session · {price}</strong>
                  <br />
                  <span className="text-[var(--muted)]">Executive member price, paid at checkout.</span>
                </span>
              </label>
            </fieldset>
          ) : null}
          {!rescheduleBooking ? (
            <>
              <label htmlFor="session-note" className="block text-[13px] font-semibold text-[var(--ink)]">What do you want to work on? <span className="font-normal text-[var(--muted)]">(optional)</span></label>
              <textarea id="session-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-[14.5px] outline-none focus:border-[#2563EB]" placeholder="e.g. Final-round prep for a Senior PM role" />
            </>
          ) : null}
          <button type="button" onClick={submit} disabled={busy} className={`${primaryBtn} w-full`}>
            {busy
              ? "One moment…"
              : rescheduleBooking
                ? "Move my session here"
                : mode === "included"
                  ? "Book my included session"
                  : `Continue to secure checkout · ${price}`}
          </button>
          {!rescheduleBooking && mode === "paid" ? (
            <p className="text-[12px] leading-5 text-[var(--muted)]">We hold this time for 30 minutes while you pay. Cancel 24 hours or more before the start for a full refund.</p>
          ) : null}
          {error ? <p role="alert" className="text-[13px] font-medium text-[#B45309]">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function UpcomingCard({
  data,
  tz,
  onNotice,
  onReschedule,
}: {
  data: CoachingPageData;
  tz: string;
  onNotice: (n: { tone: "ok" | "warn"; text: string }) => void;
  onReschedule: (id: string) => void;
}) {
  const router = useRouter();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { upcoming, past } = data.bookings;

  async function cancel(b: CoachingBookingView) {
    if (data.demo) {
      setConfirmId(null);
      return onNotice({ tone: "warn", text: "Sample mode: nothing canceled." });
    }
    setBusy(true);
    const { ok, data: res } = await postJson(`/api/coaching/bookings/${b.id}`, { action: "cancel" });
    setBusy(false);
    setConfirmId(null);
    if (!ok) return onNotice({ tone: "warn", text: typeof res.error === "string" ? res.error : "Could not cancel." });
    onNotice({
      tone: "ok",
      text: res.refundRequested ? "Session canceled. Your full refund is on its way to your original payment method." : "Session canceled.",
    });
    router.refresh();
  }

  if (!upcoming.length && !past.length) return null;

  return (
    <div role="region" className={card} aria-labelledby="upcoming-title">
      <h2 id="upcoming-title" className={sectionTitle}>Your sessions</h2>
      {upcoming.length ? (
        <ul className="mt-3 space-y-3">
          {upcoming.map((b) => (
            <li key={b.id} className="rounded-xl border border-[var(--border)] p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  {b.status === "paid" ? (
                    <p className="text-[14.5px] font-bold text-[var(--ink)]">Paid: pick a new time</p>
                  ) : (
                    <p className="text-[14.5px] font-bold text-[var(--ink)]">{whenLong(b.startsAt, tz)}</p>
                  )}
                  <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
                    {b.durationMinutes} min · {b.kind === "included" ? "Included with Executive" : formatUsd(b.priceCents)}
                  </p>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11.5px] font-bold text-emerald-700">{b.status === "paid" ? "Needs a time" : "Confirmed"}</span>
              </div>
              {b.status === "confirmed" ? (
                b.meetingUrl ? (
                  <a href={b.meetingUrl} target="_blank" rel="noopener noreferrer" className={`${primaryBtn} mt-3 w-full sm:w-auto`} style={{ color: "#fff" }}>Join video call</a>
                ) : (
                  <p className="mt-2 text-[12.5px] text-[var(--muted)]">Your coach will add the video link here before the session.</p>
                )
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {b.canChange ? (
                  <>
                    <button type="button" onClick={() => onReschedule(b.id)} className={ghostBtn}>{b.status === "paid" ? "Pick a time" : "Reschedule"}</button>
                    <button type="button" onClick={() => setConfirmId(b.id)} className={ghostBtn}>Cancel</button>
                  </>
                ) : (
                  <p className="text-[12px] text-[var(--muted)]">Changes close 24 hours before the start. Message your coach if something came up.</p>
                )}
              </div>
              {confirmId === b.id ? (
                <div className="mt-3 rounded-lg bg-slate-50 p-3 text-[13px] leading-5">
                  <p>{b.kind === "paid" ? `Cancel this session? You are more than 24 hours out, so you get a full ${formatUsd(b.priceCents)} refund.` : "Cancel this session? Your included session for that month becomes available again."}</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={busy} onClick={() => cancel(b)} className={`${ghostBtn} border-red-200 text-red-700`}>{busy ? "Canceling…" : "Yes, cancel"}</button>
                    <button type="button" onClick={() => setConfirmId(null)} className={ghostBtn}>Keep it</button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13.5px] text-[var(--muted)]">No upcoming sessions.</p>
      )}
      {past.length ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-[13px] font-semibold text-[var(--muted)]">Past and canceled ({past.length})</summary>
          <ul className="mt-2 space-y-1.5">
            {past.map((b) => (
              <li key={b.id} className="text-[12.5px] text-[var(--muted)]">
                {fmt(b.startsAt, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {b.status.replace("_", "-")}
                {b.refundStatus === "requested" ? " · refund in progress" : b.refundStatus === "issued" ? " · refunded" : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function PolicyNote({ data }: { data: CoachingPageData }) {
  return (
    <div className="mt-8 space-y-1.5 text-[12px] leading-5 text-[var(--muted)]">
      {data.entitlements.canMessageCoach ? (
        <p>Fair use: messages are open; up to {data.reviews.cap} coach reviews (resume, LinkedIn section or mock-interview answer) each calendar month, US Central. Business days are Monday to Friday.</p>
      ) : null}
      <p>Sessions: cancel or reschedule up to 24 hours before the start. Paid sessions canceled in time are refunded in full. Coach replies are written by a person, not generated by AI.</p>
    </div>
  );
}
