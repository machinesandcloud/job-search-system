import * as React from "react";
import { Text, Section } from "@react-email/components";
import { Layout, CtaButton, Divider, Signature, Step, p, muted, SITE_URL as APP } from "../base";
import { getPricingPlanById, type PricingPlanId } from "@/lib/pricing-catalog";

type RecoveryProps = {
  firstName?: string;
  planId?: string;
  unsubscribeUrl: string;
};

function resolvePlan(planId?: string) {
  const id: PricingPlanId = planId === "growth" || planId === "executive" ? planId : "search";
  return getPricingPlanById(id)!;
}

/** Back to plan selection with their plan preselected. Login bounces back here. */
export function checkoutRecoveryUrl(planId: string | undefined, step: 1 | 2) {
  const plan = resolvePlan(planId);
  return `${APP}/onboarding/plan?plan=${plan.id}&utm_source=email&utm_medium=lifecycle&utm_campaign=checkout_recovery_${step}`;
}

export function CheckoutRecovery1({ firstName, planId, unsubscribeUrl }: RecoveryProps) {
  const plan = resolvePlan(planId);
  return (
    <Layout
      preview={`Your ${plan.name} plan is saved. Pick up where you left off.`}
      headline={`Your ${plan.name} plan is one click away.`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={p()}>
        {firstName ? `${firstName}, you` : "You"} started checking out for Zari {plan.name} ({plan.price}{plan.period}) and didn't quite finish. No problem. Nothing was charged.
      </Text>
      <Text style={p()}>
        We saved your choice. The link below takes you straight back to it, and the rest takes under a minute.
      </Text>
      <CtaButton href={checkoutRecoveryUrl(plan.id, 1)}>Finish setting up {plan.name} →</CtaButton>
      <Divider />
      <Text style={muted()}>
        Hit a snag at checkout, or not sure {plan.name} is the right fit? Reply to this email and a real person will help you sort it out.
      </Text>
      <Signature />
    </Layout>
  );
}

export function CheckoutRecovery2({ firstName, planId, unsubscribeUrl }: RecoveryProps) {
  const plan = resolvePlan(planId);
  return (
    <Layout
      preview={`What ${plan.name} unlocks, and straight answers on billing.`}
      headline={`What ${plan.name} unlocks for your search.`}
      unsubscribeUrl={unsubscribeUrl}
    >
      <Text style={p()}>
        {firstName ?? "Hey"}, one more note about {plan.name}, then I'll leave it with you. Here's what you'd have the moment you subscribe:
      </Text>
      <Section style={{ margin: "16px 0 8px" }}>
        {plan.features.filter((f) => !/\bonly$/i.test(f)).slice(0, 4).map((feature, i) => (
          <Step key={feature} number={i + 1} title={feature}>
            {i === 0 ? `${plan.tokenLine}, so you can keep practicing instead of rationing sessions.` : null}
          </Step>
        ))}
      </Section>
      <Text style={p({ fontWeight: "600", marginBottom: "8px" })}>The questions people usually have</Text>
      <Section style={{ margin: "0 0 8px" }}>
        <Step number={1} title="Is it really month to month?">
          Yes. {plan.price} a month, billed monthly. Monthly means monthly: no annual lock-in.
        </Step>
        <Step number={2} title="Can I cancel?">
          Anytime, from Billing in your account, in a couple of clicks. You keep access until the end of the month you paid for.
        </Step>
        <Step number={3} title="What if I only need it for my search?">
          That's what most people do. Subscribe while you're searching, cancel when you've signed the offer.
        </Step>
      </Section>
      <CtaButton href={checkoutRecoveryUrl(plan.id, 2)}>Start {plan.name} →</CtaButton>
      <Divider />
      <Text style={muted()}>This is the last reminder about this checkout. Questions? Just reply.</Text>
      <Signature />
    </Layout>
  );
}
