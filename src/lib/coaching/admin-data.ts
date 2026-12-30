/** Coach-admin view models (inbox, thread, bookings, settings) plus non-production sample data. */
import { getReadablePlanName } from "@/lib/billing";
import { computeReplyDeadline, isOverdue } from "@/lib/coaching/time";
import {
  getCoachAvailability,
  getCoachBio,
  getCoachThreadForAdmin,
  getWeeklyCap,
  listAvailabilityWindows,
  listBookingsForAdmin,
  listCoachInbox,
  planIdFromSubscription,
} from "@/lib/coaching/service";
import { prisma } from "@/lib/db";
import { getCoachPeriodKey } from "@/lib/coaching/time";

export type InboxRow = {
  threadId: string;
  memberName: string;
  email: string;
  planName: string;
  priority: boolean;
  awaiting: boolean;
  replyDueAt: string | null;
  overdue: boolean;
  lastMessageAt: string;
  lastExcerpt: string;
  lastFrom: "member" | "coach";
};

/** Waiting threads first, earliest deadline first (Executive wins ties); then the rest by recency. */
export function sortInbox<T extends { awaiting: boolean; replyDueAt: string | null; priority: boolean; lastMessageAt: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.awaiting !== b.awaiting) return a.awaiting ? -1 : 1;
    if (a.awaiting && b.awaiting) {
      const da = a.replyDueAt ? Date.parse(a.replyDueAt) : Number.MAX_SAFE_INTEGER;
      const db = b.replyDueAt ? Date.parse(b.replyDueAt) : Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      if (a.priority !== b.priority) return a.priority ? -1 : 1;
    }
    return Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt);
  });
}

function displayName(u: { firstName?: string | null; lastName?: string | null; email: string }) {
  return `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email.split("@")[0];
}

function excerpt(text: string, max = 140) {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export async function loadInbox(now = new Date()): Promise<InboxRow[]> {
  const threads = await listCoachInbox();
  return sortInbox(
    threads.map((t) => {
      const last = t.messages[0];
      const sub = t.user.account?.subscription;
      const planId = planIdFromSubscription(sub);
      return {
        threadId: t.id,
        memberName: displayName(t.user),
        email: t.user.email,
        planName: planId ? getReadablePlanName(planId) : "No active plan",
        priority: t.priority,
        awaiting: Boolean(t.awaitingSince),
        replyDueAt: t.replyDueAt?.toISOString() ?? null,
        overdue: Boolean(t.awaitingSince) && isOverdue(t.replyDueAt, now),
        lastMessageAt: t.lastMessageAt.toISOString(),
        lastExcerpt: last ? excerpt(last.body) : "",
        lastFrom: last?.authorType === "coach" ? "coach" : "member",
      };
    }),
  );
}

export type AdminThreadView = {
  threadId: string;
  memberName: string;
  email: string;
  planName: string;
  priority: boolean;
  awaiting: boolean;
  replyDueAt: string | null;
  overdue: boolean;
  reviewsUsedThisMonth: number;
  messages: Array<{ id: string; authorType: "member" | "coach"; authorEmail: string | null; body: string; createdAt: string; reviewKind: string | null; reviewStatus: string | null }>;
};

export async function loadAdminThread(threadId: string, now = new Date()): Promise<AdminThreadView | null> {
  const t = await getCoachThreadForAdmin(threadId);
  if (!t) return null;
  const used = await prisma.coachReviewUsage.count({ where: { userId: t.userId, periodKey: getCoachPeriodKey(now) } });
  const planId = planIdFromSubscription(t.user.account?.subscription);
  return {
    threadId: t.id,
    memberName: displayName(t.user),
    email: t.user.email,
    planName: planId ? getReadablePlanName(planId) : "No active plan",
    priority: t.priority,
    awaiting: Boolean(t.awaitingSince),
    replyDueAt: t.replyDueAt?.toISOString() ?? null,
    overdue: Boolean(t.awaitingSince) && isOverdue(t.replyDueAt, now),
    reviewsUsedThisMonth: used,
    messages: t.messages.map((m) => ({
      id: m.id,
      authorType: m.authorType === "coach" ? "coach" : "member",
      authorEmail: m.authorEmail,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
      reviewKind: m.reviewKind,
      reviewStatus: m.reviewStatus,
    })),
  };
}

export type AdminBookingRow = {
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
  coachNote: string | null;
  refundStatus: string;
  refundNote: string | null;
  canceledBy: string | null;
  isPast: boolean;
};

export async function loadAdminBookings(scope: "upcoming" | "past" | "attention", now = new Date()): Promise<AdminBookingRow[]> {
  const rows = await listBookingsForAdmin({ scope, now });
  return rows.map((b) => ({
    id: b.id,
    memberName: displayName(b.user),
    email: b.user.email,
    startsAt: b.startsAt.toISOString(),
    durationMinutes: b.durationMinutes,
    kind: b.kind,
    status: b.status,
    priceCents: b.priceCents,
    planAtBooking: b.planAtBooking,
    meetingUrl: b.meetingUrl,
    memberNote: b.memberNote,
    coachNote: b.coachNote,
    refundStatus: b.refundStatus,
    refundNote: b.refundNote,
    canceledBy: b.canceledBy,
    isPast: b.startsAt.getTime() < now.getTime(),
  }));
}

export type AdminSettingsView = {
  weeklyCap: number;
  bio: string;
  windows: Array<{ weekday: number; startMinute: number; endMinute: number; active: boolean }>;
  openSlotsNext4Weeks: number;
};

export async function loadAdminSettings(): Promise<AdminSettingsView> {
  const [weeklyCap, bio, windows, availability] = await Promise.all([getWeeklyCap(), getCoachBio(), listAvailabilityWindows(), getCoachAvailability()]);
  return {
    weeklyCap,
    bio,
    windows: windows.map((w) => ({ weekday: w.weekday, startMinute: w.startMinute, endMinute: w.endMinute, active: w.active })),
    openSlotsNext4Weeks: availability.slots.length,
  };
}

/** Counts for the overview badges. */
export async function loadCoachingCounts(now = new Date()) {
  const [awaiting, overdue, attention] = await Promise.all([
    prisma.coachThread.count({ where: { awaitingSince: { not: null } } }),
    prisma.coachThread.count({ where: { awaitingSince: { not: null }, replyDueAt: { lt: now } } }),
    prisma.coachBooking.count({ where: { OR: [{ status: "paid" }, { refundStatus: "requested" }] } }),
  ]);
  return { awaiting, overdue, attention };
}

// ─── Sample data (non-production only) ───────────────────────────────────────

export function demoInbox(now = new Date()): InboxRow[] {
  const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const rows: InboxRow[] = [
    { name: "Priya Shah", email: "priya@example.com", plan: "Executive", priority: true, sentH: 3, last: "Can you look at my VP Product summary before Friday's panel?" },
    { name: "Marcus Lee", email: "marcus@example.com", plan: "Growth", priority: false, sentH: 30, last: "Here is my LinkedIn About section. Too long?" },
    { name: "Dana Ortiz", email: "dana@example.com", plan: "Growth", priority: false, sentH: 6, last: "Quick question about negotiating a counter offer." },
    { name: "Sam Chen", email: "sam@example.com", plan: "Growth", priority: false, sentH: -1, last: "Thanks, that framing helped a lot!" },
  ].map((r, i) => {
    const sent = at(Math.abs(r.sentH));
    const awaiting = r.sentH >= 0;
    const due = awaiting ? computeReplyDeadline(sent, { priority: r.priority }) : null;
    return {
      threadId: `demo-${i + 1}`,
      memberName: r.name,
      email: r.email,
      planName: r.plan,
      priority: r.priority,
      awaiting,
      replyDueAt: due?.toISOString() ?? null,
      overdue: awaiting && isOverdue(due, now),
      lastMessageAt: sent.toISOString(),
      lastExcerpt: r.last,
      lastFrom: awaiting ? "member" : "coach",
    };
  });
  return sortInbox(rows);
}

export function demoThread(now = new Date()): AdminThreadView {
  const at = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  return {
    threadId: "demo-1",
    memberName: "Priya Shah",
    email: "priya@example.com",
    planName: "Executive",
    priority: true,
    awaiting: true,
    replyDueAt: computeReplyDeadline(new Date(now.getTime() - 3 * 3_600_000), { priority: true }).toISOString(),
    overdue: false,
    reviewsUsedThisMonth: 1,
    messages: [
      { id: "d1", authorType: "member", authorEmail: "priya@example.com", body: "I have a VP Product panel on Friday. Here is my summary:\n\nProduct leader with 12 years building B2B platforms…", createdAt: at(26), reviewKind: "resume", reviewStatus: "used" },
      { id: "d2", authorType: "coach", authorEmail: "coach@zaricoach.com", body: "Strong base. Lead with the platform you scaled and the revenue it unlocked; cut the tools list.", createdAt: at(22), reviewKind: null, reviewStatus: null },
      { id: "d3", authorType: "member", authorEmail: "priya@example.com", body: "Updated version attached below. Can you check the opening line and the board-facing bullet?", createdAt: at(3), reviewKind: "resume", reviewStatus: "requested" },
    ],
  };
}

export function demoBookings(now = new Date()): AdminBookingRow[] {
  const day = (d: number, h: number) => {
    const t = new Date(now.getTime() + d * 86_400_000);
    t.setUTCHours(h, 0, 0, 0);
    return t.toISOString();
  };
  return [
    { id: "bk1", memberName: "Priya Shah", email: "priya@example.com", startsAt: day(1, 15), durationMinutes: 30, kind: "included", status: "confirmed", priceCents: 0, planAtBooking: "executive", meetingUrl: null, memberNote: "Panel prep for VP Product", coachNote: null, refundStatus: "none", refundNote: null, canceledBy: null, isPast: false },
    { id: "bk2", memberName: "Marcus Lee", email: "marcus@example.com", startsAt: day(3, 20), durationMinutes: 45, kind: "paid", status: "confirmed", priceCents: 11900, planAtBooking: "growth", meetingUrl: "https://meet.google.com/abc-defg-hij", memberNote: null, coachNote: null, refundStatus: "none", refundNote: null, canceledBy: null, isPast: false },
    { id: "bk3", memberName: "Alex Kim", email: "alex@example.com", startsAt: day(5, 16), durationMinutes: 45, kind: "paid", status: "canceled", priceCents: 14900, planAtBooking: null, meetingUrl: null, memberNote: null, coachNote: null, refundStatus: "requested", refundNote: null, canceledBy: "member", isPast: false },
  ];
}

export function demoSettings(): AdminSettingsView {
  return {
    weeklyCap: 10,
    bio: "",
    windows: [1, 2, 3, 4].flatMap((weekday) => [
      { weekday, startMinute: 9 * 60, endMinute: 12 * 60, active: true },
      { weekday, startMinute: 14 * 60, endMinute: 17 * 60, active: true },
    ]),
    openSlotsNext4Weeks: 92,
  };
}
