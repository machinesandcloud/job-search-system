/**
 * Booking flows: paid checkout holds, Executive included sessions, webhook
 * confirmation, cancel/reschedule, coach-side status changes and reminders.
 */
import type Stripe from "stripe";
import { prisma } from "@/lib/db";
import { logAppEvent } from "@/lib/billing";
import {
  HOLD_MINUTES,
  INCLUDED_SESSION_MINUTES,
  PAID_SESSION_MINUTES,
  canMemberChangeBooking,
  formatUsd,
  getSessionStripePriceId,
} from "@/lib/coaching/entitlements";
import { claimRescheduleSlot, claimSlot, type ClaimFailure, type ClaimStore } from "@/lib/coaching/claim";
import { CLAIM_ERROR_MESSAGES, isOccupying, slotKey } from "@/lib/coaching/slots";
import { getCoachPeriodKey, getCoachWeekKey } from "@/lib/coaching/time";
import { expireStaleHolds, prismaClaimStore, type CoachingViewer } from "@/lib/coaching/service";
import { formatWhen, sendBookingConfirmation, sendBookingReminder, sendCoachBookingAlert } from "@/lib/coaching/notify";

export function claimFailureMessage(reason: ClaimFailure) {
  if (reason === "included_used") return "Your included session for that month is already booked. You can book an extra session at your member price.";
  return CLAIM_ERROR_MESSAGES[reason];
}

function cleanNote(note?: string | null) {
  const v = `${note || ""}`.trim();
  return v ? v.slice(0, 1000) : null;
}

function cleanTimeZone(tz?: string | null) {
  const v = `${tz || ""}`.trim().slice(0, 64);
  if (!v) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return v;
  } catch {
    return null;
  }
}

async function claimConfirmationSend(bookingId: string) {
  const res = await prisma.coachBooking.updateMany({ where: { id: bookingId, confirmationSentAt: null }, data: { confirmationSentAt: new Date() } });
  return res.count === 1;
}

async function sendConfirmationOnce(bookingId: string) {
  if (!(await claimConfirmationSend(bookingId))) return;
  const booking = await prisma.coachBooking.findUnique({ where: { id: bookingId }, include: { user: true } });
  if (!booking) return;
  await sendBookingConfirmation(booking);
}

// ─── Create ──────────────────────────────────────────────────────────────────

export type CreateBookingResult =
  | { ok: true; bookingId: string; checkoutUrl?: string | null; confirmed: boolean }
  | { ok: false; status: number; error: string };

export async function createIncludedBooking(input: {
  viewer: CoachingViewer;
  startsAt: Date;
  note?: string | null;
  timeZone?: string | null;
  now?: Date;
  store?: ClaimStore;
}): Promise<CreateBookingResult> {
  const now = input.now ?? new Date();
  if (input.viewer.entitlements.includedSessionsPerMonth < 1) {
    return { ok: false, status: 403, error: "Included sessions are part of the Executive plan." };
  }
  const periodKey = getCoachPeriodKey(input.startsAt);
  const result = await claimSlot(input.store ?? prismaClaimStore, {
    requestedStart: input.startsAt,
    now,
    data: {
      userId: input.viewer.userId,
      accountId: input.viewer.accountId,
      kind: "included",
      status: "confirmed",
      durationMinutes: INCLUDED_SESSION_MINUTES,
      planAtBooking: input.viewer.planId,
      priceCents: 0,
      holdExpiresAt: null,
      memberNote: cleanNote(input.note),
      includedPeriodKey: periodKey,
    },
  });
  if (!result.ok) return { ok: false, status: 409, error: claimFailureMessage(result.reason) };

  const tz = cleanTimeZone(input.timeZone);
  if (tz) await prisma.coachBooking.update({ where: { id: result.bookingId }, data: { memberTimeZone: tz } });
  await logAppEvent("coach_booking_confirmed", { accountId: input.viewer.accountId, userId: input.viewer.userId, metadataJson: { bookingId: result.bookingId, kind: "included" } });
  await sendConfirmationOnce(result.bookingId);
  await sendCoachBookingAlert({
    title: "New included session booked",
    lines: [`${input.viewer.email} (Executive)`, formatWhen(result.slot.startsAt), `${INCLUDED_SESSION_MINUTES} minutes · included`],
  });
  return { ok: true, bookingId: result.bookingId, confirmed: true };
}

export async function createPaidBookingCheckout(input: {
  viewer: CoachingViewer;
  startsAt: Date;
  note?: string | null;
  timeZone?: string | null;
  origin: string;
  stripe: Stripe;
  customerId?: string | null;
  now?: Date;
  store?: ClaimStore;
}): Promise<CreateBookingResult> {
  const now = input.now ?? new Date();
  const { entitlements } = input.viewer;
  // Stripe requires checkout expiry >= 30 minutes; the hold lasts exactly as long as the checkout.
  const holdExpiresAt = new Date(now.getTime() + (HOLD_MINUTES + 1) * 60_000);
  const result = await claimSlot(input.store ?? prismaClaimStore, {
    requestedStart: input.startsAt,
    now,
    data: {
      userId: input.viewer.userId,
      accountId: input.viewer.accountId,
      kind: "paid",
      status: "held",
      durationMinutes: PAID_SESSION_MINUTES,
      planAtBooking: input.viewer.planId,
      priceCents: entitlements.sessionPriceCents,
      holdExpiresAt,
      memberNote: cleanNote(input.note),
    },
  });
  if (!result.ok) return { ok: false, status: 409, error: claimFailureMessage(result.reason) };

  const priceId = getSessionStripePriceId(entitlements.sessionPriceTier);
  const whenLabel = formatWhen(result.slot.startsAt, cleanTimeZone(input.timeZone));
  let session: Stripe.Checkout.Session;
  try {
    session = await input.stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        priceId
          ? { price: priceId, quantity: 1 }
          : {
              price_data: {
                currency: "usd",
                product_data: {
                  name: `Zari 1:1 coaching session (${PAID_SESSION_MINUTES} min)`,
                  description: `Video session with your Zari coach on ${whenLabel}.`,
                },
                unit_amount: entitlements.sessionPriceCents,
              },
              quantity: 1,
            },
      ],
      expires_at: Math.floor(holdExpiresAt.getTime() / 1000),
      success_url: `${input.origin}/coaching?booked=${result.bookingId}`,
      cancel_url: `${input.origin}/coaching?checkout=canceled&booking=${result.bookingId}`,
      client_reference_id: input.viewer.accountId,
      metadata: {
        coachBooking: "true",
        bookingId: result.bookingId,
        accountId: input.viewer.accountId,
        userId: input.viewer.userId,
        priceTier: entitlements.sessionPriceTier,
        slot: slotKey(result.slot.startsAt),
      },
      payment_intent_data: { metadata: { coachBooking: "true", bookingId: result.bookingId } },
      ...(input.customerId ? { customer: input.customerId } : { customer_email: input.viewer.email }),
    });
  } catch (error) {
    await releaseHold(result.bookingId, "checkout_expired");
    console.error("[coaching] checkout create failed", error instanceof Error ? error.message : error);
    return { ok: false, status: 502, error: "Could not open checkout. Please try again." };
  }

  await prisma.coachBooking.update({
    where: { id: result.bookingId },
    data: { stripeCheckoutSessionId: session.id, memberTimeZone: cleanTimeZone(input.timeZone) },
  });
  await logAppEvent("coach_booking_checkout_started", {
    accountId: input.viewer.accountId,
    userId: input.viewer.userId,
    metadataJson: { bookingId: result.bookingId, sessionId: session.id, priceCents: entitlements.sessionPriceCents, tier: entitlements.sessionPriceTier },
  });
  return { ok: true, bookingId: result.bookingId, checkoutUrl: session.url, confirmed: false };
}

/** Releases an unpaid hold (checkout canceled/expired). Paid bookings are never touched. */
export async function releaseHold(bookingId: string, reason: "checkout_expired" | "hold_expired" | "member", userId?: string) {
  const res = await prisma.coachBooking.updateMany({
    where: { id: bookingId, status: "held", ...(userId ? { userId } : {}) },
    data: { status: "canceled", canceledBy: reason, canceledAt: new Date(), activeSlotKey: null },
  });
  return res.count === 1;
}

// ─── Webhook ─────────────────────────────────────────────────────────────────

export type ConfirmResult = { status: "confirmed" | "already" | "needs_reschedule" | "unpaid" | "not_found"; bookingId: string | null };

/**
 * checkout.session.completed for a coaching booking. Idempotent. If the hold
 * lapsed before the webhook arrived, the slot is re-claimed under the calendar
 * lock; if someone else took it, the booking is kept as "paid" so the coach
 * can reschedule (never double-booked, never silently lost).
 */
export async function confirmCoachBookingFromCheckout(session: Stripe.Checkout.Session, deps: { store?: ClaimStore; now?: Date } = {}): Promise<ConfirmResult> {
  const now = deps.now ?? new Date();
  const bookingId = session.metadata?.bookingId || null;
  if (!bookingId) return { status: "not_found", bookingId: null };
  if (session.payment_status && session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
    return { status: "unpaid", bookingId };
  }
  const booking = await prisma.coachBooking.findUnique({ where: { id: bookingId } });
  if (!booking) return { status: "not_found", bookingId };
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || null;

  if (["confirmed", "completed", "no_show"].includes(booking.status)) return { status: "already", bookingId };
  if (booking.status === "paid") return { status: "needs_reschedule", bookingId };

  if (booking.status === "held") {
    const res = await prisma.coachBooking.updateMany({
      where: { id: booking.id, status: "held" },
      data: { status: "confirmed", holdExpiresAt: null, stripeCheckoutSessionId: session.id, stripePaymentIntentId: paymentIntentId },
    });
    if (res.count === 1) {
      await sendConfirmationOnce(booking.id);
      await alertNewPaidBooking(booking.id);
      return { status: "confirmed", bookingId };
    }
  }

  // Hold lapsed (or a concurrent update happened): try to win the same slot back.
  const store = deps.store ?? prismaClaimStore;
  const reclaimed = await store.withLock(async (tx) => {
    const occupants = await tx.listOccupants(booking.startsAt);
    const clash = occupants.some((o) => o.id !== booking.id && isOccupying(o, now) && Math.abs(o.startsAt.getTime() - booking.startsAt.getTime()) < 60 * 60_000);
    const cap = await tx.getWeeklyCap();
    const weekKey = getCoachWeekKey(booking.startsAt);
    const inWeek = occupants.filter((o) => o.id !== booking.id && isOccupying(o, now) && getCoachWeekKey(o.startsAt) === weekKey).length;
    if (clash || inWeek >= cap || booking.startsAt.getTime() < now.getTime()) return false;
    await tx.moveBooking(booking.id, { startsAt: booking.startsAt, endsAt: booking.endsAt, weekKey, activeSlotKey: slotKey(booking.startsAt) });
    return true;
  }).catch((error) => {
    console.error("[coaching] reclaim failed", error instanceof Error ? error.message : error);
    return false;
  });

  if (reclaimed) {
    await prisma.coachBooking.update({
      where: { id: booking.id },
      data: { holdExpiresAt: null, canceledAt: null, canceledBy: null, stripeCheckoutSessionId: session.id, stripePaymentIntentId: paymentIntentId },
    });
    await sendConfirmationOnce(booking.id);
    await alertNewPaidBooking(booking.id);
    return { status: "confirmed", bookingId };
  }

  await prisma.coachBooking.update({
    where: { id: booking.id },
    data: { status: "paid", activeSlotKey: null, holdExpiresAt: null, canceledAt: null, canceledBy: null, stripeCheckoutSessionId: session.id, stripePaymentIntentId: paymentIntentId },
  });
  await sendCoachBookingAlert({
    title: "Paid session needs a new time",
    lines: [
      `Booking ${booking.id} was paid after its hold lapsed and the original time is no longer free.`,
      `Original time: ${formatWhen(booking.startsAt)}`,
      "The member can pick a new time from their Coach page, or you can refund from Stripe.",
    ],
  });
  return { status: "needs_reschedule", bookingId };
}

async function alertNewPaidBooking(bookingId: string) {
  const b = await prisma.coachBooking.findUnique({ where: { id: bookingId }, include: { user: { select: { email: true } } } });
  if (!b) return;
  await sendCoachBookingAlert({
    title: "New paid session booked",
    lines: [`${b.user.email} (${b.planAtBooking || "no plan"})`, formatWhen(b.startsAt), `${b.durationMinutes} minutes · ${formatUsd(b.priceCents)}`],
  });
}

// ─── Member cancel / reschedule ──────────────────────────────────────────────

export type ChangeResult = { ok: true; refundRequested?: boolean } | { ok: false; status: number; error: string };

export async function cancelBookingByMember(input: { bookingId: string; userId: string; now?: Date }): Promise<ChangeResult> {
  const now = input.now ?? new Date();
  const booking = await prisma.coachBooking.findFirst({ where: { id: input.bookingId, userId: input.userId } });
  if (!booking) return { ok: false, status: 404, error: "Booking not found." };
  if (booking.status === "held") {
    await releaseHold(booking.id, "member", input.userId);
    return { ok: true };
  }
  if (booking.status !== "confirmed" && booking.status !== "paid") {
    return { ok: false, status: 409, error: "This session can no longer be canceled." };
  }
  if (booking.status === "confirmed" && !canMemberChangeBooking(booking.startsAt, now)) {
    return { ok: false, status: 409, error: "Sessions can be canceled up to 24 hours before the start. Message your coach if something came up." };
  }
  const refundRequested = booking.kind === "paid" && booking.priceCents > 0;
  await prisma.$transaction([
    prisma.coachBooking.update({
      where: { id: booking.id },
      data: { status: "canceled", canceledBy: "member", canceledAt: now, activeSlotKey: null, refundStatus: refundRequested ? "requested" : "none" },
    }),
    // Included session canceled in time: the month's included session is available again.
    prisma.coachIncludedSessionUsage.deleteMany({ where: { bookingId: booking.id } }),
  ]);
  await logAppEvent("coach_booking_canceled", { accountId: booking.accountId, userId: input.userId, metadataJson: { bookingId: booking.id, refundRequested } });
  await sendCoachBookingAlert({
    title: refundRequested ? "Session canceled: refund due" : "Session canceled",
    lines: [
      `Booking ${booking.id} · ${formatWhen(booking.startsAt)}`,
      refundRequested
        ? `Canceled 24h+ before the start, so a full refund of ${formatUsd(booking.priceCents)} is due. Issue it in Stripe, then mark it issued in coach admin.`
        : "Included session; nothing to refund.",
    ],
  });
  return { ok: true, refundRequested };
}

export async function rescheduleBookingByMember(input: { bookingId: string; userId: string; startsAt: Date; now?: Date; store?: ClaimStore }): Promise<ChangeResult> {
  const now = input.now ?? new Date();
  const booking = await prisma.coachBooking.findFirst({ where: { id: input.bookingId, userId: input.userId } });
  if (!booking) return { ok: false, status: 404, error: "Booking not found." };
  if (booking.status !== "confirmed" && booking.status !== "paid") {
    return { ok: false, status: 409, error: "This session can no longer be rescheduled." };
  }
  if (booking.status === "confirmed" && !canMemberChangeBooking(booking.startsAt, now)) {
    return { ok: false, status: 409, error: "Sessions can be moved up to 24 hours before the start. Message your coach if something came up." };
  }
  const result = await claimRescheduleSlot(input.store ?? prismaClaimStore, {
    bookingId: booking.id,
    userId: input.userId,
    durationMinutes: booking.durationMinutes,
    requestedStart: input.startsAt,
    now,
    includedPeriodKey: booking.kind === "included" ? getCoachPeriodKey(input.startsAt) : null,
  });
  if (!result.ok) return { ok: false, status: 409, error: claimFailureMessage(result.reason) };
  await prisma.coachBooking.update({ where: { id: booking.id }, data: { confirmationSentAt: null } });
  await sendConfirmationOnce(booking.id);
  await sendCoachBookingAlert({ title: "Session rescheduled", lines: [`Booking ${booking.id}`, `From ${formatWhen(booking.startsAt)}`, `To ${formatWhen(result.slot.startsAt)}`] });
  return { ok: true };
}

// ─── Coach actions ───────────────────────────────────────────────────────────

export type CoachBookingAction =
  | { action: "meeting_link"; meetingUrl: string }
  | { action: "complete" }
  | { action: "no_show" }
  | { action: "cancel"; note?: string }
  | { action: "refund_issued"; note?: string }
  | { action: "refund_not_eligible"; note?: string }
  | { action: "coach_note"; note: string };

export function normalizeMeetingUrl(value: string) {
  const v = value.trim();
  if (!v) return "";
  try {
    const url = new URL(v);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export async function applyCoachBookingAction(bookingId: string, input: CoachBookingAction, actorEmail: string): Promise<ChangeResult> {
  const booking = await prisma.coachBooking.findUnique({ where: { id: bookingId } });
  if (!booking) return { ok: false, status: 404, error: "Booking not found." };
  const now = new Date();
  switch (input.action) {
    case "meeting_link": {
      const url = normalizeMeetingUrl(input.meetingUrl);
      if (url === null) return { ok: false, status: 400, error: "Use a full https:// meeting link." };
      await prisma.coachBooking.update({ where: { id: bookingId }, data: { meetingUrl: url || null } });
      return { ok: true };
    }
    case "complete":
    case "no_show": {
      if (booking.status !== "confirmed") return { ok: false, status: 409, error: "Only confirmed sessions can be closed out." };
      await prisma.coachBooking.update({ where: { id: bookingId }, data: { status: input.action === "complete" ? "completed" : "no_show" } });
      return { ok: true };
    }
    case "cancel": {
      if (!["confirmed", "paid", "held"].includes(booking.status)) return { ok: false, status: 409, error: "Booking is already closed." };
      const refundDue = booking.kind === "paid" && booking.priceCents > 0 && booking.status !== "held";
      await prisma.$transaction([
        prisma.coachBooking.update({
          where: { id: bookingId },
          data: {
            status: "canceled",
            canceledBy: "coach",
            canceledAt: now,
            activeSlotKey: null,
            refundStatus: refundDue ? "requested" : booking.refundStatus,
            coachNote: input.note ? `${booking.coachNote ? `${booking.coachNote}\n` : ""}[${actorEmail}] ${input.note}` : booking.coachNote,
          },
        }),
        prisma.coachIncludedSessionUsage.deleteMany({ where: { bookingId } }),
      ]);
      return { ok: true, refundRequested: refundDue };
    }
    case "refund_issued":
    case "refund_not_eligible": {
      await prisma.coachBooking.update({
        where: { id: bookingId },
        data: {
          refundStatus: input.action === "refund_issued" ? "issued" : "not_eligible",
          refundNote: `${input.note || ""}`.trim().slice(0, 1000) || `${input.action === "refund_issued" ? "Refund issued in Stripe" : "Not eligible"} · ${actorEmail}`,
        },
      });
      return { ok: true };
    }
    case "coach_note": {
      await prisma.coachBooking.update({ where: { id: bookingId }, data: { coachNote: input.note.slice(0, 4000) } });
      return { ok: true };
    }
  }
}

// ─── Cron: reminders + hold sweep ────────────────────────────────────────────

export async function runCoachingHourly(now = new Date()) {
  const expired = await expireStaleHolds(prisma, now);
  const due = await prisma.coachBooking.findMany({
    where: { status: "confirmed", reminderSentAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + 24 * 3_600_000) } },
    include: { user: true },
    take: 100,
  });
  let reminded = 0;
  for (const booking of due) {
    // Claim first so overlapping cron runs never double-send.
    const claimed = await prisma.coachBooking.updateMany({ where: { id: booking.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count !== 1) continue;
    // Booked within the last 24h: the confirmation email already covers it.
    if (booking.createdAt.getTime() > booking.startsAt.getTime() - 24 * 3_600_000 && booking.confirmationSentAt) continue;
    if (await sendBookingReminder(booking)) reminded += 1;
  }
  return { holdsExpired: expired.count, reminded, due: due.length };
}
