// Paywall moment: a user tried something their plan doesn't include (or used their
// free preview). Logged as `subscription_upgrade_required` for the funnel, and the
// first time ever, enrolls the upsell_limit sequence with copy for their situation.

import { prisma, isDatabaseReady } from "@/lib/db";
import { enroll } from "@/lib/email-sequences";

export type PaywallHit = {
  accountId?: string | null;
  userId?: string | null;
  email?: string | null;
  firstName?: string | null;
  featureName: string;
  reason: "feature_locked" | "free_preview_used" | "free_credits_used" | "plan_too_low";
  tier: "free" | "paid";
  currentPlanId?: string | null;
  requiredPlanId?: string | null;
  stage?: string | null;
  extra?: Record<string, unknown>;
};

/** Pure: whether a paywall hit should start upsell_limit (first ever enrollment only). */
export function shouldEnrollUpsell(input: { email?: string | null; alreadyEnrolled: boolean; suppressed: boolean }) {
  return Boolean(input.email) && !input.alreadyEnrolled && !input.suppressed;
}

/** Never throws: the paywall response must not depend on logging or email. */
export async function recordPaywallHit(hit: PaywallHit): Promise<void> {
  if (!isDatabaseReady()) return;
  try {
    await prisma.appEvent.create({
      data: {
        eventName: "subscription_upgrade_required",
        accountId: hit.accountId || null,
        userId: hit.userId || null,
        metadataJson: {
          featureName: hit.featureName,
          reason: hit.reason,
          tier: hit.tier,
          stage: hit.stage ?? null,
          currentPlanId: hit.currentPlanId ?? null,
          requiredPlanId: hit.requiredPlanId ?? null,
          ...(hit.extra || {}),
        },
      },
    });
  } catch { /* non-fatal */ }

  const email = hit.email?.trim().toLowerCase();
  if (!email) return;
  try {
    const [existing, suppressed] = await Promise.all([
      prisma.emailSequenceEnrollment.findUnique({ where: { email_sequence: { email, sequence: "upsell_limit" } }, select: { id: true } }),
      prisma.emailSuppression.findUnique({ where: { email } }),
    ]);
    if (!shouldEnrollUpsell({ email, alreadyEnrolled: Boolean(existing), suppressed: Boolean(suppressed) })) return;
    // First email the next day, not the same minute: they just saw the in-app prompt.
    await enroll(
      "upsell_limit",
      email,
      {
        firstName: hit.firstName || undefined,
        topFeature: hit.featureName,
        audience: hit.tier,
        requiredPlanId: hit.requiredPlanId || "search",
      },
      new Date(Date.now() + 20 * 60 * 60 * 1000),
    );
  } catch (err) {
    console.error("[paywall] upsell enroll failed", err instanceof Error ? err.message : err);
  }
}
