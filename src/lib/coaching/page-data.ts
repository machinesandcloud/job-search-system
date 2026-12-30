/**
 * Serializable data for the member /coaching page, plus a sample-data builder
 * used only outside production (?demo=growth|executive|search) for layout checks.
 */
import { getCoachingEntitlements, canMemberChangeBooking, SESSION_PRICE_CENTS, type CoachingEntitlements, type CoachingPlanId } from "@/lib/coaching/entitlements";
import { getCoachPeriodKey } from "@/lib/coaching/time";
import { computeOpenSlots } from "@/lib/coaching/slots";
import { prisma } from "@/lib/db";
import * as service from "@/lib/coaching/service";
import type { CoachingViewer } from "@/lib/coaching/service";

export type CoachingMessageView = {
  id: string;
  authorType: "member" | "coach";
  body: string;
  createdAt: string;
  reviewKind: string | null;
  reviewStatus: string | null;
};

export type CoachingBookingView = {
  id: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  kind: "paid" | "included";
  status: string;
  meetingUrl: string | null;
  priceCents: number;
  refundStatus: string;
  canChange: boolean;
};

export type CoachingPageData = {
  demo: boolean;
  viewer: { firstName: string | null; planId: CoachingPlanId; isStaff: boolean };
  entitlements: CoachingEntitlements;
  coachBio: string;
  thread: { messages: CoachingMessageView[]; replyDueAt: string | null; awaiting: boolean };
  reviews: { cap: number; used: number; pending: number; remaining: number };
  availability: {
    slots: string[];
    nextOpening: string | null;
    /** The soonest bookable week is at the weekly cap. */
    currentWeekFull: boolean;
    hasWindows: boolean;
  };
  bookings: { upcoming: CoachingBookingView[]; past: CoachingBookingView[] };
  /** US Central months ("2027-01") whose included Executive session is already used. */
  includedUsedPeriods: string[];
  prices: typeof SESSION_PRICE_CENTS;
};

type BookingRow = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  kind: string;
  status: string;
  meetingUrl: string | null;
  priceCents: number;
  refundStatus: string;
};

export function toBookingViews(rows: BookingRow[], now: Date) {
  const view = (b: BookingRow): CoachingBookingView => ({
    id: b.id,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    durationMinutes: b.durationMinutes,
    kind: b.kind === "included" ? "included" : "paid",
    status: b.status,
    meetingUrl: b.status === "confirmed" ? b.meetingUrl : null,
    priceCents: b.priceCents,
    refundStatus: b.refundStatus,
    canChange: b.status === "paid" || (b.status === "confirmed" && canMemberChangeBooking(b.startsAt, now)),
  });
  const upcoming = rows
    .filter((b) => b.status === "paid" || (b.status === "confirmed" && b.endsAt.getTime() >= now.getTime()))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map(view);
  const upcomingIds = new Set(upcoming.map((b) => b.id));
  const past = rows.filter((b) => !upcomingIds.has(b.id) && b.status !== "held").slice(0, 10).map(view);
  return { upcoming, past };
}

/** The soonest week with any availability windows has no open slot left (at the cap or fully booked). */
export function firstWeekFull(input: { allSlotWeeks: string[]; openSlotWeeks: string[] }) {
  const first = input.allSlotWeeks[0];
  return Boolean(first && !input.openSlotWeeks.includes(first));
}

export async function loadCoachingPageData(viewer: CoachingViewer, now = new Date()): Promise<CoachingPageData> {
  const [thread, counts, availability, bookingRows, includedRows, coachBio, windows] = await Promise.all([
    service.getMemberThread(viewer.userId),
    service.getReviewCounts(prisma, viewer.userId, now),
    service.getCoachAvailability({ now }),
    service.listMemberBookings(viewer.userId),
    prisma.coachIncludedSessionUsage.findMany({ where: { userId: viewer.userId }, select: { periodKey: true } }),
    service.getCoachBio(),
    prisma.coachAvailabilityWindow.findMany({ where: { active: true } }),
  ]);
  const cap = viewer.entitlements.reviewCapPerMonth;
  const allWeeks = computeOpenSlots({ windows, occupants: [], weeklyCap: Number.MAX_SAFE_INTEGER, now }).slots.map((s) => s.weekKey);
  return {
    demo: false,
    viewer: { firstName: viewer.firstName, planId: viewer.planId, isStaff: viewer.isStaff },
    entitlements: viewer.entitlements,
    coachBio,
    thread: {
      messages: (thread?.messages || []).map((m) => ({
        id: m.id,
        authorType: m.authorType === "coach" ? "coach" : "member",
        body: m.body,
        createdAt: m.createdAt.toISOString(),
        reviewKind: m.reviewKind,
        reviewStatus: m.reviewStatus,
      })),
      replyDueAt: thread?.replyDueAt?.toISOString() ?? null,
      awaiting: Boolean(thread?.awaitingSince),
    },
    reviews: { cap, used: counts.used, pending: counts.pending, remaining: Math.max(0, cap - counts.used - counts.pending) },
    availability: {
      slots: availability.slots.map((s) => s.startsAt.toISOString()),
      nextOpening: availability.nextOpening?.toISOString() ?? null,
      currentWeekFull: firstWeekFull({ allSlotWeeks: allWeeks, openSlotWeeks: availability.slots.map((s) => s.weekKey) }),
      hasWindows: availability.hasWindows,
    },
    bookings: toBookingViews(bookingRows, now),
    includedUsedPeriods: includedRows.map((r) => r.periodKey),
    prices: SESSION_PRICE_CENTS,
  };
}

// ─── Sample data (non-production only) ───────────────────────────────────────

const DEMO_WINDOWS = [1, 2, 3, 4].flatMap((weekday) => [
  { weekday, startMinute: 9 * 60, endMinute: 12 * 60 },
  { weekday, startMinute: 14 * 60, endMinute: 17 * 60 },
]);

export function buildDemoCoachingPageData(planParam: string | undefined, now = new Date()): CoachingPageData {
  const planId: CoachingPlanId = planParam === "executive" ? "executive" : planParam === "search" ? "search" : planParam === "free" ? null : "growth";
  const entitlements = getCoachingEntitlements(planId);
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const canMessage = entitlements.canMessageCoach;
  const messages: CoachingMessageView[] = canMessage
    ? [
        { id: "m1", authorType: "member", body: "Hi! I have a final-round interview for a Senior PM role next Thursday. Could you look at my answer to \"Tell me about a product you shipped that failed\"? I keep running long.", createdAt: ago(50), reviewKind: "interview_answer", reviewStatus: "used" },
        { id: "m2", authorType: "coach", body: "Thanks for sending this. The story is strong, but the lesson arrives at minute three. Lead with the decision you'd make differently, then give the two facts that prove you learned it. Try a 90-second version and send it back.", createdAt: ago(30), reviewKind: null, reviewStatus: null },
        { id: "m3", authorType: "member", body: "Here's the shorter version. I cut the background to one sentence and moved the lesson up front.", createdAt: ago(2), reviewKind: null, reviewStatus: null },
      ]
    : [];
  const occupied = computeOpenSlots({ windows: DEMO_WINDOWS, occupants: [], weeklyCap: 99, now }).slots;
  // Fill the first bookable week to show the "week is full" state on executive demo.
  const occupants =
    planId === "executive"
      ? occupied.filter((s) => s.weekKey === occupied[0]?.weekKey).slice(0, 10).map((s, i) => ({ id: `o${i}`, startsAt: s.startsAt, status: "confirmed" }))
      : occupied.slice(0, 3).map((s, i) => ({ id: `o${i}`, startsAt: s.startsAt, status: "confirmed" }));
  const open = computeOpenSlots({ windows: DEMO_WINDOWS, occupants, weeklyCap: 10, now });
  const upcomingStart = open.slots[2]?.startsAt ?? new Date(now.getTime() + 3 * 86_400_000);
  const bookings =
    planId === "executive"
      ? toBookingViews(
          [
            { id: "b1", startsAt: upcomingStart, endsAt: new Date(upcomingStart.getTime() + 30 * 60_000), durationMinutes: 30, kind: "included", status: "confirmed", meetingUrl: "https://meet.google.com/abc-defg-hij", priceCents: 0, refundStatus: "none" },
          ],
          now,
        )
      : { upcoming: [], past: [] };
  return {
    demo: true,
    viewer: { firstName: "Jordan", planId, isStaff: false },
    entitlements,
    coachBio: "",
    thread: { messages, replyDueAt: canMessage ? new Date(now.getTime() + 20 * 3_600_000).toISOString() : null, awaiting: canMessage },
    reviews: { cap: entitlements.reviewCapPerMonth, used: canMessage ? 1 : 0, pending: 0, remaining: canMessage ? entitlements.reviewCapPerMonth - 1 : 0 },
    availability: {
      slots: open.slots.map((s) => s.startsAt.toISOString()),
      nextOpening: open.nextOpening?.toISOString() ?? null,
      currentWeekFull: firstWeekFull({ allSlotWeeks: occupied.map((s) => s.weekKey), openSlotWeeks: open.slots.map((s) => s.weekKey) }),
      hasWindows: true,
    },
    bookings,
    includedUsedPeriods: planId === "executive" ? [getCoachPeriodKey(upcomingStart)] : [],
    prices: SESSION_PRICE_CENTS,
  };
}
