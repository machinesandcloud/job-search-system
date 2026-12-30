/**
 * Human-coaching entitlements per plan. Pure functions: every API route resolves
 * the member's plan on the server and calls these — the client never decides.
 */
import type { PricingPlanId } from "@/lib/pricing-catalog";

export type CoachingPlanId = PricingPlanId | null; // null = free account / no active plan
export type SessionPriceTier = "standard" | "growth" | "executive";

export const COACH_REVIEW_CAP_PER_MONTH = 4;
export const PAID_SESSION_MINUTES = 45;
export const INCLUDED_SESSION_MINUTES = 30;
export const DEFAULT_WEEKLY_SESSION_CAP = 10;
export const HOLD_MINUTES = 30;
/** Grace after the 30-minute checkout expiry so a late webhook can still confirm. */
export const HOLD_GRACE_MINUTES = 5;
export const CANCEL_CUTOFF_HOURS = 24;
export const MIN_BOOKING_LEAD_HOURS = 24;
export const BOOKING_HORIZON_DAYS = 28;
export const MAX_MESSAGE_CHARS = 6000;
export const MAX_MEMBER_MESSAGES_PER_DAY = 25;

export const SESSION_PRICE_CENTS: Record<SessionPriceTier, number> = {
  standard: 14900,
  growth: 11900,
  executive: 9900,
};

export const REVIEW_KINDS = ["resume", "linkedin", "interview_answer"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export const REVIEW_KIND_LABEL: Record<ReviewKind, string> = {
  resume: "Resume",
  linkedin: "LinkedIn section",
  interview_answer: "Mock-interview answer",
};

export function isReviewKind(value: unknown): value is ReviewKind {
  return typeof value === "string" && (REVIEW_KINDS as readonly string[]).includes(value);
}

export type CoachingEntitlements = {
  planId: CoachingPlanId;
  canMessageCoach: boolean;
  reviewCapPerMonth: number;
  includedSessionsPerMonth: number;
  priorityReplies: boolean;
  sessionPriceTier: SessionPriceTier;
  sessionPriceCents: number;
  canBookPaidSession: boolean;
};

export function getCoachingEntitlements(planId: CoachingPlanId): CoachingEntitlements {
  const growthOrAbove = planId === "growth" || planId === "executive";
  const executive = planId === "executive";
  const tier: SessionPriceTier = executive ? "executive" : planId === "growth" ? "growth" : "standard";
  return {
    planId,
    canMessageCoach: growthOrAbove,
    reviewCapPerMonth: growthOrAbove ? COACH_REVIEW_CAP_PER_MONTH : 0,
    includedSessionsPerMonth: executive ? 1 : 0,
    priorityReplies: executive,
    sessionPriceTier: tier,
    sessionPriceCents: SESSION_PRICE_CENTS[tier],
    // Everyone signed in can book a paid session; non-members pay the standard price.
    canBookPaidSession: true,
  };
}

export function getSessionPriceCents(planId: CoachingPlanId) {
  return getCoachingEntitlements(planId).sessionPriceCents;
}

/** Optional pre-created Stripe prices; when unset, checkout uses inline price_data (like top-ups). */
export function getSessionStripePriceId(tier: SessionPriceTier, env: Record<string, string | undefined> = process.env) {
  const key =
    tier === "executive"
      ? "STRIPE_PRICE_ID_SESSION_EXECUTIVE"
      : tier === "growth"
        ? "STRIPE_PRICE_ID_SESSION_GROWTH"
        : "STRIPE_PRICE_ID_SESSION_STANDARD";
  const value = `${env[key] || ""}`.trim();
  return value || null;
}

export function reviewsRemaining(input: { cap: number; used: number; pending: number }) {
  return Math.max(0, input.cap - input.used - input.pending);
}

export function formatUsd(cents: number) {
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

/** Cancel/reschedule allowed only up to 24h before the start. */
export function canMemberChangeBooking(startsAt: Date, now = new Date()) {
  return startsAt.getTime() - now.getTime() >= CANCEL_CUTOFF_HOURS * 3_600_000;
}
