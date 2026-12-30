/**
 * Database layer for human coaching: threads, review credits, availability,
 * bookings. Entitlements are always resolved on the server from the member's
 * subscription (see resolveCoachingViewer) — never from client input.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  canAccessSubscriptionStatus,
  getCurrentSubscriptionAccess,
  getPricingCatalogPlanId,
} from "@/lib/billing";
import {
  COACH_REVIEW_CAP_PER_MONTH,
  DEFAULT_WEEKLY_SESSION_CAP,
  HOLD_GRACE_MINUTES,
  getCoachingEntitlements,
  type CoachingEntitlements,
  type CoachingPlanId,
} from "@/lib/coaching/entitlements";
import { computeReplyDeadline, getCoachPeriodKey, getCoachWeekKey } from "@/lib/coaching/time";
import {
  ACTIVE_BOOKING_STATUSES,
  computeOpenSlots,
  isOccupying,
  type AvailabilityWindowInput,
  type SlotOccupant,
} from "@/lib/coaching/slots";
import { SlotConflictError, type ClaimStore, type ClaimTx } from "@/lib/coaching/claim";

type Tx = Prisma.TransactionClient;

/** Coach-wide advisory lock id for all slot claims (one coaching calendar). */
const COACH_CALENDAR_LOCK_ID = 727_001;

// ─── Viewer / plan resolution ────────────────────────────────────────────────

export type CoachingViewer = {
  userId: string;
  accountId: string;
  email: string;
  firstName: string | null;
  isStaff: boolean;
  planId: CoachingPlanId;
  entitlements: CoachingEntitlements;
};

export function planIdFromSubscription(sub?: { status?: string | null; planName?: string | null; stripePriceId?: string | null } | null): CoachingPlanId {
  if (!sub || !canAccessSubscriptionStatus(sub.status)) return null;
  return getPricingCatalogPlanId(sub.planName, sub.stripePriceId);
}

export async function resolveCoachingViewer(): Promise<CoachingViewer | null> {
  const access = await getCurrentSubscriptionAccess();
  if (!access.ok || !access.user || !access.account) return null;
  const isStaff = access.user.role === "admin" || access.user.role === "support";
  // Staff preview the top tier; members get exactly what their active subscription pays for.
  const planId: CoachingPlanId = isStaff ? "executive" : planIdFromSubscription(access.subscription);
  return {
    userId: access.user.id,
    accountId: access.account.id,
    email: access.user.email,
    firstName: access.user.firstName ?? null,
    isStaff,
    planId,
    entitlements: getCoachingEntitlements(planId),
  };
}

// ─── Settings ────────────────────────────────────────────────────────────────

export const COACH_SETTING_WEEKLY_CAP = "weekly_session_cap";
export const COACH_SETTING_BIO = "coach_bio";

export function envWeeklyCap() {
  const n = Number.parseInt(`${process.env.COACH_WEEKLY_SESSION_CAP || ""}`, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_WEEKLY_SESSION_CAP;
}

async function readWeeklyCap(client: Tx | typeof prisma) {
  const row = await client.coachSetting.findUnique({ where: { key: COACH_SETTING_WEEKLY_CAP } });
  const n = typeof row?.value === "number" ? row.value : Number.NaN;
  return Number.isInteger(n) && n >= 0 ? n : envWeeklyCap();
}

export async function getWeeklyCap() {
  return readWeeklyCap(prisma);
}

export async function getCoachBio(): Promise<string> {
  const row = await prisma.coachSetting.findUnique({ where: { key: COACH_SETTING_BIO } }).catch(() => null);
  return typeof row?.value === "string" ? row.value.trim() : "";
}

export async function saveCoachSettings(input: { weeklyCap?: number; bio?: string; updatedBy: string }) {
  const ops = [];
  if (input.weeklyCap !== undefined) {
    ops.push(
      prisma.coachSetting.upsert({
        where: { key: COACH_SETTING_WEEKLY_CAP },
        update: { value: input.weeklyCap, updatedBy: input.updatedBy },
        create: { key: COACH_SETTING_WEEKLY_CAP, value: input.weeklyCap, updatedBy: input.updatedBy },
      }),
    );
  }
  if (input.bio !== undefined) {
    ops.push(
      prisma.coachSetting.upsert({
        where: { key: COACH_SETTING_BIO },
        update: { value: input.bio, updatedBy: input.updatedBy },
        create: { key: COACH_SETTING_BIO, value: input.bio, updatedBy: input.updatedBy },
      }),
    );
  }
  await prisma.$transaction(ops);
}

export async function listAvailabilityWindows() {
  return prisma.coachAvailabilityWindow.findMany({ orderBy: [{ weekday: "asc" }, { startMinute: "asc" }] });
}

export async function replaceAvailabilityWindows(windows: AvailabilityWindowInput[]) {
  await prisma.$transaction([
    prisma.coachAvailabilityWindow.deleteMany({}),
    prisma.coachAvailabilityWindow.createMany({
      data: windows.map((w) => ({ weekday: w.weekday, startMinute: w.startMinute, endMinute: w.endMinute, active: w.active !== false })),
    }),
  ]);
}

// ─── Review credits ──────────────────────────────────────────────────────────

export async function getReviewCounts(client: Tx | typeof prisma, userId: string, now = new Date()) {
  const periodKey = getCoachPeriodKey(now);
  const [used, pendingMessages] = await Promise.all([
    client.coachReviewUsage.count({ where: { userId, periodKey } }),
    client.coachMessage.findMany({
      where: { reviewStatus: "requested", authorType: "member", thread: { userId } },
      select: { createdAt: true },
    }),
  ]);
  const pending = pendingMessages.filter((m) => getCoachPeriodKey(m.createdAt) === periodKey).length;
  return { periodKey, used, pending };
}

// ─── Threads ─────────────────────────────────────────────────────────────────

export async function getMemberThread(userId: string) {
  return prisma.coachThread.findUnique({
    where: { userId },
    include: { messages: { orderBy: { createdAt: "asc" }, take: 200 } },
  });
}

export type PostMemberMessageResult =
  | { ok: true; messageId: string; threadId: string; replyDueAt: Date | null }
  | { ok: false; status: number; error: string };

export async function postMemberMessage(input: {
  viewer: CoachingViewer;
  body: string;
  reviewKind?: string | null;
  now?: Date;
}): Promise<PostMemberMessageResult> {
  const now = input.now ?? new Date();
  const { viewer } = input;
  if (!viewer.entitlements.canMessageCoach) {
    return { ok: false, status: 403, error: "Coach messages are included with Growth and Executive." };
  }
  const priority = viewer.entitlements.priorityReplies;

  return prisma.$transaction(async (tx) => {
    // Serialize this member's review requests so two tabs cannot overspend the cap.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coach-member:${viewer.userId}`}))`;

    if (input.reviewKind) {
      const counts = await getReviewCounts(tx, viewer.userId, now);
      if (counts.used + counts.pending >= viewer.entitlements.reviewCapPerMonth) {
        return { ok: false as const, status: 409, error: `You have used all ${viewer.entitlements.reviewCapPerMonth} coach reviews this month. You can still send messages, and reviews reset on the 1st.` };
      }
    }

    const existing = await tx.coachThread.findUnique({ where: { userId: viewer.userId } });
    const awaitingSince = existing?.awaitingSince ?? now;
    const replyDueAt = existing?.awaitingSince && existing.replyDueAt ? existing.replyDueAt : computeReplyDeadline(now, { priority });
    const thread = existing
      ? await tx.coachThread.update({
          where: { id: existing.id },
          data: { awaitingSince, replyDueAt, priority, lastMessageAt: now, memberLastReadAt: now },
        })
      : await tx.coachThread.create({
          data: { userId: viewer.userId, awaitingSince, replyDueAt, priority, lastMessageAt: now, memberLastReadAt: now },
        });

    const message = await tx.coachMessage.create({
      data: {
        threadId: thread.id,
        authorType: "member",
        authorUserId: viewer.userId,
        authorEmail: viewer.email,
        body: input.body,
        reviewKind: input.reviewKind || null,
        reviewStatus: input.reviewKind ? "requested" : null,
        createdAt: now,
      },
    });
    return { ok: true as const, messageId: message.id, threadId: thread.id, replyDueAt: thread.replyDueAt };
  });
}

export async function postCoachReply(input: { threadId: string; coachUserId: string; coachEmail: string; body: string; now?: Date }) {
  const now = input.now ?? new Date();
  return prisma.$transaction(async (tx) => {
    const thread = await tx.coachThread.findUnique({ where: { id: input.threadId }, include: { user: true } });
    if (!thread) return null;
    const message = await tx.coachMessage.create({
      data: { threadId: thread.id, authorType: "coach", authorUserId: input.coachUserId, authorEmail: input.coachEmail, body: input.body, createdAt: now },
    });
    await tx.coachThread.update({
      where: { id: thread.id },
      data: { awaitingSince: null, replyDueAt: null, lastMessageAt: now },
    });
    return { message, user: thread.user };
  });
}

export type MarkReviewResult = { ok: true } | { ok: false; status: number; error: string };

/** Coach marks a member message as a used review (cap-checked) or declines the request. */
export async function markReview(input: { messageId: string; action: "used" | "declined"; kind?: string | null; coachEmail: string }): Promise<MarkReviewResult> {
  return prisma.$transaction(async (tx) => {
    const message = await tx.coachMessage.findUnique({ where: { id: input.messageId }, include: { thread: true, reviewUsage: true } });
    if (!message || message.authorType !== "member") return { ok: false as const, status: 404, error: "Member message not found." };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coach-member:${message.thread.userId}`}))`;

    if (input.action === "declined") {
      if (message.reviewUsage) await tx.coachReviewUsage.delete({ where: { id: message.reviewUsage.id } });
      await tx.coachMessage.update({ where: { id: message.id }, data: { reviewStatus: "declined" } });
      return { ok: true as const };
    }

    if (message.reviewUsage) return { ok: true as const };
    const periodKey = getCoachPeriodKey(message.createdAt);
    const used = await tx.coachReviewUsage.count({ where: { userId: message.thread.userId, periodKey } });
    if (used >= COACH_REVIEW_CAP_PER_MONTH) {
      return { ok: false as const, status: 409, error: `This member already used ${COACH_REVIEW_CAP_PER_MONTH} reviews in ${periodKey}.` };
    }
    await tx.coachReviewUsage.create({
      data: { userId: message.thread.userId, periodKey, kind: input.kind || message.reviewKind || "resume", messageId: message.id, markedBy: input.coachEmail },
    });
    await tx.coachMessage.update({ where: { id: message.id }, data: { reviewStatus: "used", reviewKind: input.kind || message.reviewKind || "resume" } });
    return { ok: true as const };
  });
}

export async function listCoachInbox() {
  const threads = await prisma.coachThread.findMany({
    orderBy: [{ lastMessageAt: "desc" }],
    take: 300,
    include: {
      user: { select: { id: true, email: true, firstName: true, lastName: true, account: { select: { subscription: { select: { status: true, planName: true, stripePriceId: true } } } } } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  return threads;
}

export async function getCoachThreadForAdmin(threadId: string) {
  return prisma.coachThread.findUnique({
    where: { id: threadId },
    include: {
      user: { select: { id: true, email: true, firstName: true, lastName: true, account: { select: { subscription: { select: { status: true, planName: true, stripePriceId: true } } } } } },
      messages: { orderBy: { createdAt: "asc" }, take: 500 },
    },
  });
}

// ─── Bookings: claim store ───────────────────────────────────────────────────

function occupantsFromRows(rows: Array<{ id: string; startsAt: Date; status: string; holdExpiresAt: Date | null }>): SlotOccupant[] {
  return rows.map((r) => ({ id: r.id, startsAt: r.startsAt, status: r.status, holdExpiresAt: r.holdExpiresAt }));
}

export async function expireStaleHolds(client: Tx | typeof prisma, now = new Date()) {
  const cutoff = new Date(now.getTime() - HOLD_GRACE_MINUTES * 60_000);
  return client.coachBooking.updateMany({
    where: { status: "held", holdExpiresAt: { lt: cutoff } },
    data: { status: "canceled", canceledBy: "hold_expired", canceledAt: now, activeSlotKey: null },
  });
}

function isUniqueOn(error: unknown, field: string) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  const target = (error.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.includes(field) : `${target || ""}`.includes(field);
}

function makeClaimTx(tx: Tx): ClaimTx {
  return {
    async expireStaleHolds(now) {
      await expireStaleHolds(tx, now);
    },
    async listWindows() {
      return tx.coachAvailabilityWindow.findMany({ where: { active: true } });
    },
    getWeeklyCap: () => readWeeklyCap(tx),
    async listOccupants(around) {
      const rows = await tx.coachBooking.findMany({
        where: {
          status: { in: [...ACTIVE_BOOKING_STATUSES] },
          startsAt: { gte: new Date(around.getTime() - 9 * 86_400_000), lte: new Date(around.getTime() + 9 * 86_400_000) },
        },
        select: { id: true, startsAt: true, status: true, holdExpiresAt: true },
      });
      return occupantsFromRows(rows);
    },
    async hasIncludedUsage(userId, periodKey, excludeBookingId) {
      const row = await tx.coachIncludedSessionUsage.findUnique({ where: { userId_periodKey: { userId, periodKey } } });
      return Boolean(row && row.bookingId !== excludeBookingId);
    },
    async insertBooking(data) {
      try {
        const booking = await tx.coachBooking.create({
          data: {
            userId: data.userId,
            accountId: data.accountId ?? null,
            kind: data.kind,
            status: data.status,
            startsAt: data.startsAt,
            endsAt: data.endsAt,
            durationMinutes: data.durationMinutes,
            weekKey: data.weekKey,
            activeSlotKey: data.activeSlotKey,
            planAtBooking: data.planAtBooking,
            priceCents: data.priceCents,
            holdExpiresAt: data.holdExpiresAt,
            memberNote: data.memberNote ?? null,
          },
        });
        if (data.kind === "included" && data.includedPeriodKey) {
          await tx.coachIncludedSessionUsage.create({ data: { userId: data.userId, periodKey: data.includedPeriodKey, bookingId: booking.id } });
        }
        return { id: booking.id };
      } catch (error) {
        if (isUniqueOn(error, "activeSlotKey")) throw new SlotConflictError();
        throw error;
      }
    },
    async moveBooking(bookingId, slot) {
      try {
        await tx.coachBooking.update({
          where: { id: bookingId },
          data: {
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            weekKey: slot.weekKey,
            activeSlotKey: slot.activeSlotKey,
            status: "confirmed",
            reminderSentAt: null,
          },
        });
        if (slot.includedPeriodKey) {
          await tx.coachIncludedSessionUsage.updateMany({ where: { bookingId }, data: { periodKey: slot.includedPeriodKey } });
        }
      } catch (error) {
        if (isUniqueOn(error, "activeSlotKey")) throw new SlotConflictError();
        throw error;
      }
    },
  };
}

export const prismaClaimStore: ClaimStore = {
  withLock(fn) {
    return prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COACH_CALENDAR_LOCK_ID}::bigint)`;
        return fn(makeClaimTx(tx));
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
  },
};

// ─── Bookings: queries ───────────────────────────────────────────────────────

export async function getCoachAvailability(input: { now?: Date; excludeBookingId?: string } = {}) {
  const now = input.now ?? new Date();
  const [windows, weeklyCap, rows] = await Promise.all([
    prisma.coachAvailabilityWindow.findMany({ where: { active: true } }),
    getWeeklyCap(),
    prisma.coachBooking.findMany({
      where: { status: { in: [...ACTIVE_BOOKING_STATUSES] }, startsAt: { gte: new Date(now.getTime() - 8 * 86_400_000) } },
      select: { id: true, startsAt: true, status: true, holdExpiresAt: true },
    }),
  ]);
  return {
    weeklyCap,
    hasWindows: windows.length > 0,
    ...computeOpenSlots({ windows, occupants: occupantsFromRows(rows), weeklyCap, now, excludeBookingId: input.excludeBookingId }),
  };
}

export async function listMemberBookings(userId: string) {
  return prisma.coachBooking.findMany({
    where: { userId, status: { not: "held" } },
    orderBy: { startsAt: "desc" },
    take: 50,
  });
}

export async function getIncludedUsageForPeriod(userId: string, periodKey: string) {
  return prisma.coachIncludedSessionUsage.findUnique({ where: { userId_periodKey: { userId, periodKey } } });
}

export async function listBookingsForAdmin(input: { scope: "upcoming" | "past" | "attention"; now?: Date }) {
  const now = input.now ?? new Date();
  const where: Prisma.CoachBookingWhereInput =
    input.scope === "upcoming"
      ? { status: { in: ["confirmed", "paid"] }, endsAt: { gte: now } }
      : input.scope === "attention"
        ? { OR: [{ status: "paid" }, { refundStatus: "requested" }, { status: "confirmed", endsAt: { lt: now } }] }
        : { OR: [{ endsAt: { lt: now } }, { status: { in: ["canceled", "completed", "no_show"] } }] };
  return prisma.coachBooking.findMany({
    where: input.scope === "past" ? { AND: [where, { NOT: { canceledBy: { in: ["hold_expired", "checkout_expired"] } } }] } : where,
    orderBy: { startsAt: input.scope === "past" ? "desc" : "asc" },
    take: 200,
    include: { user: { select: { email: true, firstName: true, lastName: true } } },
  });
}

export function bookingWeekKey(startsAt: Date) {
  return getCoachWeekKey(startsAt);
}

export { isOccupying };
