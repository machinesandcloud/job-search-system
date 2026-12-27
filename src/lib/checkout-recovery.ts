// Abandoned-checkout recovery.
//
// Two triggers feed one sequence (checkout_recovery, 2 emails):
//   1. The hourly sweep: checkout_started with no checkout_completed after ~1h.
//   2. Stripe checkout.session.expired (sessions expire 24h after creation).
// Whichever arrives first enrolls; the other sees the same checkout session and skips.
// Canceled on checkout.session.completed / subscription active, and re-checked
// right before each send by the sequence engine.

import { prisma, isDatabaseReady } from "@/lib/db";
import { cancelMany, enroll } from "@/lib/email-sequences";

export const RECOVERY_SEQUENCE = "checkout_recovery" as const;
/** How long after checkout_started with no completion we call it abandoned. */
export const ABANDON_AFTER_MS = 60 * 60 * 1000;
/** Sweep window: older abandoned checkouts are left alone. */
export const SWEEP_LOOKBACK_MS = 48 * 60 * 60 * 1000;
/** Do not restart recovery for the same person more often than this. */
export const RECOVERY_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

const ACTIVE_STATUSES = new Set(["active", "trialing"]);

export type ExistingRecovery = {
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  canceledAt: Date | null;
  metadata: unknown;
} | null;

export type RecoveryDecision =
  | { action: "enroll"; firstSendAt: Date }
  | { action: "skip"; reason: "subscribed" | "suppressed" | "same_session" | "in_progress" | "cooldown" | "no_email" };

/** Pure decision: should this abandoned checkout start the recovery sequence? */
export function decideRecoveryEnrollment(input: {
  email: string | null | undefined;
  subscriptionStatus: string | null | undefined;
  suppressed: boolean;
  existing: ExistingRecovery;
  sessionId: string | null | undefined;
  abandonedAt: Date;
  now: Date;
}): RecoveryDecision {
  if (!input.email) return { action: "skip", reason: "no_email" };
  if (input.subscriptionStatus && ACTIVE_STATUSES.has(input.subscriptionStatus)) return { action: "skip", reason: "subscribed" };
  if (input.suppressed) return { action: "skip", reason: "suppressed" };

  const existing = input.existing;
  if (existing) {
    const meta = (existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {}) as Record<string, unknown>;
    if (input.sessionId && meta.sessionId === input.sessionId) return { action: "skip", reason: "same_session" };
    if (!existing.completedAt && !existing.canceledAt) return { action: "skip", reason: "in_progress" };
    if (input.now.getTime() - existing.updatedAt.getTime() < RECOVERY_COOLDOWN_MS) return { action: "skip", reason: "cooldown" };
  }

  const target = input.abandonedAt.getTime() + ABANDON_AFTER_MS;
  return { action: "enroll", firstSendAt: new Date(Math.max(target, input.now.getTime())) };
}

export type StartedCheckout = {
  userId: string | null;
  accountId: string | null;
  createdAt: Date;
  sessionId: string | null;
  planId: string | null;
  billing: string | null;
};

/**
 * Pure: latest checkout_started per user that is older than ABANDON_AFTER_MS and has
 * no checkout_completed for the account at or after it.
 */
export function pickAbandonedCheckouts(input: {
  started: StartedCheckout[];
  completed: Array<{ accountId: string | null; createdAt: Date }>;
  now: Date;
}): StartedCheckout[] {
  const latestByUser = new Map<string, StartedCheckout>();
  for (const event of input.started) {
    if (!event.userId) continue;
    const prev = latestByUser.get(event.userId);
    if (!prev || prev.createdAt < event.createdAt) latestByUser.set(event.userId, event);
  }
  const lastCompletion = new Map<string, Date>();
  for (const event of input.completed) {
    if (!event.accountId) continue;
    const prev = lastCompletion.get(event.accountId);
    if (!prev || prev < event.createdAt) lastCompletion.set(event.accountId, event.createdAt);
  }
  return [...latestByUser.values()].filter((event) => {
    if (input.now.getTime() - event.createdAt.getTime() < ABANDON_AFTER_MS) return false;
    const done = event.accountId ? lastCompletion.get(event.accountId) : undefined;
    return !done || done < event.createdAt;
  });
}

function str(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

/** Enrolls one abandoned checkout if the decision allows it. Never throws. */
export async function enrollCheckoutRecovery(input: {
  email: string | null | undefined;
  firstName?: string | null;
  subscriptionStatus?: string | null;
  planId?: string | null;
  billing?: string | null;
  sessionId?: string | null;
  abandonedAt: Date;
  trigger: "sweep" | "stripe_expired";
  now?: Date;
}): Promise<RecoveryDecision> {
  const now = input.now ?? new Date();
  const email = input.email?.trim().toLowerCase() || null;
  try {
    if (!email || !isDatabaseReady()) return { action: "skip", reason: "no_email" };
    const [existing, suppression] = await Promise.all([
      prisma.emailSequenceEnrollment.findUnique({
        where: { email_sequence: { email, sequence: RECOVERY_SEQUENCE } },
        select: { createdAt: true, updatedAt: true, completedAt: true, canceledAt: true, metadata: true },
      }),
      prisma.emailSuppression.findUnique({ where: { email } }),
    ]);
    const decision = decideRecoveryEnrollment({
      email,
      subscriptionStatus: input.subscriptionStatus,
      suppressed: Boolean(suppression),
      existing,
      sessionId: input.sessionId,
      abandonedAt: input.abandonedAt,
      now,
    });
    if (decision.action === "enroll") {
      const planId = input.planId === "growth" || input.planId === "executive" ? input.planId : "search";
      await enroll(
        RECOVERY_SEQUENCE,
        email,
        {
          firstName: input.firstName || undefined,
          planId,
          billing: input.billing || "monthly",
          sessionId: input.sessionId || undefined,
          trigger: input.trigger,
        },
        decision.firstSendAt,
      );
    }
    return decision;
  } catch (error) {
    console.error("[checkout-recovery] enroll failed", error instanceof Error ? error.message : error);
    return { action: "skip", reason: "no_email" };
  }
}

/**
 * A checkout completed: stop the pre-purchase nudges (recovery + the free-tier
 * paywall upsell). Checkout only runs for accounts without an active plan, so this
 * never touches upsell emails for existing subscribers.
 */
export async function cancelCheckoutRecovery(...emails: Array<string | null | undefined>) {
  const unique = [...new Set(emails.map((e) => e?.trim().toLowerCase()).filter((e): e is string => Boolean(e)))];
  await Promise.all(unique.map((email) => cancelMany(email, [RECOVERY_SEQUENCE, "upsell_limit"]).catch(() => {})));
}

/** Hourly: find checkouts started 1h-48h ago with no completion and enroll them. Batched, no N+1 reads. */
export async function sweepAbandonedCheckouts(now: Date = new Date()) {
  const result = { candidates: 0, enrolled: 0, skipped: 0 };
  if (!isDatabaseReady()) return result;

  const since = new Date(now.getTime() - SWEEP_LOOKBACK_MS);
  const startedRows = await prisma.appEvent.findMany({
    where: { eventName: "checkout_started", createdAt: { gte: since } },
    select: { userId: true, accountId: true, createdAt: true, metadataJson: true },
  });
  if (startedRows.length === 0) return result;

  const started: StartedCheckout[] = startedRows.map((row) => {
    const meta = (row.metadataJson && typeof row.metadataJson === "object" ? row.metadataJson : {}) as Record<string, unknown>;
    return {
      userId: row.userId,
      accountId: row.accountId,
      createdAt: row.createdAt,
      sessionId: str(meta.sessionId),
      planId: str(meta.requestedPlanId),
      billing: str(meta.billing),
    };
  });
  const accountIds = [...new Set(started.map((s) => s.accountId).filter((id): id is string => Boolean(id)))];
  const completed = await prisma.appEvent.findMany({
    where: { eventName: "checkout_completed", accountId: { in: accountIds }, createdAt: { gte: since } },
    select: { accountId: true, createdAt: true },
  });

  const abandoned = pickAbandonedCheckouts({ started, completed, now });
  result.candidates = abandoned.length;
  if (abandoned.length === 0) return result;

  const users = await prisma.user.findMany({
    where: { id: { in: abandoned.map((a) => a.userId!) } },
    select: { id: true, email: true, firstName: true, account: { select: { subscription: { select: { status: true } } } } },
  });
  const userById = new Map(users.map((u) => [u.id, u]));

  for (const checkout of abandoned) {
    const user = userById.get(checkout.userId!);
    const decision = await enrollCheckoutRecovery({
      email: user?.email,
      firstName: user?.firstName,
      subscriptionStatus: user?.account?.subscription?.status ?? null,
      planId: checkout.planId,
      billing: checkout.billing,
      sessionId: checkout.sessionId,
      abandonedAt: checkout.createdAt,
      trigger: "sweep",
      now,
    });
    if (decision.action === "enroll") result.enrolled++;
    else result.skipped++;
  }
  return result;
}
