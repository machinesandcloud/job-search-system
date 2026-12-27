import Link from "next/link";
import { redirect } from "next/navigation";
import { PlatformLogoutButton } from "@/components/platform-logout-button";
import { PricingSelectionContent } from "@/components/pricing-selection-content";
import { SubscriptionCheckoutButton } from "@/components/subscription-checkout-button";
import { ZariLogo } from "@/components/zari-logo";
import { canAccessSubscriptionStatus, syncCurrentUserToBillingIdentity } from "@/lib/billing";
import { PRICING_PLANS } from "@/lib/pricing-catalog";
import { getStripeSubscriptionPriceId } from "@/lib/stripe";
import { getCurrentUserId } from "@/lib/mvp/auth";

export default async function OnboardingPlanPage({ searchParams }: { searchParams: Promise<{ upgrade?: string; plan?: string }> }) {
  const params = await searchParams;
  const preselected = PRICING_PLANS.find((plan) => plan.id === `${params.plan || ""}`.trim().toLowerCase()) ?? null;
  const userId = await getCurrentUserId();
  if (!userId) {
    // Links from recovery/upsell emails: sign in, then come straight back to this plan.
    if (preselected) redirect(`/login?next=${encodeURIComponent(`/onboarding/plan?plan=${preselected.id}`)}`);
    redirect("/signup");
  }

  const identity = await syncCurrentUserToBillingIdentity().catch(() => null);
  if (identity?.user?.role === "admin" || identity?.user?.role === "support") {
    redirect("/dashboard");
  }
  const isUpgrading = Boolean(params.upgrade);
  if (!isUpgrading && identity?.subscription && canAccessSubscriptionStatus(identity.subscription.status)) {
    redirect("/dashboard");
  }

  const checkoutAvailability = Object.fromEntries(
    PRICING_PLANS.map((plan) => [plan.id, Boolean(getStripeSubscriptionPriceId(plan.id))])
  ) as Record<(typeof PRICING_PLANS)[number]["id"], boolean>;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-white/85 backdrop-blur-2xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-3">
            <ZariLogo size={36} />
            <div>
              <p className="text-[15px] font-extrabold tracking-[-0.03em] text-[var(--ink)]">Zari</p>
              <p className="text-[12px] text-[var(--muted)]">Plan selection</p>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            <PlatformLogoutButton
              className="rounded-full border border-[var(--border)] px-4 py-2 text-[13px] font-semibold text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
            />
          </div>
        </div>
      </header>

      <main>
        {preselected && checkoutAvailability[preselected.id] ? (
          <section className="mx-auto max-w-3xl px-4 pt-8 sm:px-6">
            <div className="flex flex-col gap-4 rounded-2xl border-2 border-[var(--brand)] bg-white p-5 shadow-[var(--shadow-md)] sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div>
                <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-[var(--brand)]">Pick up where you left off</p>
                <p className="mt-1 text-[18px] font-extrabold tracking-[-0.02em] text-[var(--ink)]">
                  {preselected.name} · {preselected.price}{preselected.period}
                </p>
                <p className="mt-1 text-[13.5px] text-[var(--muted)]">Billed monthly. Cancel anytime from Billing.</p>
              </div>
              <div className="sm:w-[240px] [&>div]:mt-0">
                <SubscriptionCheckoutButton
                  planId={preselected.id}
                  label={`Continue with ${preselected.name}`}
                  className="flex w-full items-center justify-center rounded-2xl bg-[var(--brand)] py-3.5 text-[14px] font-semibold text-white transition-all hover:-translate-y-0.5"
                />
              </div>
            </div>
          </section>
        ) : null}
        <PricingSelectionContent
          authenticated
          checkoutAvailability={checkoutAvailability}
          eyebrow="One last step"
          titlePrimary="Choose the plan for your"
          titleAccent="next move."
          subtitle="Choose the plan that gives you the right level of coaching for what you are working on now."
          showProof={false}
        />
      </main>
    </div>
  );
}
