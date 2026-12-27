import { describe, expect, it } from "vitest";
import * as React from "react";
import { render } from "@react-email/render";
import { CheckoutRecovery1, CheckoutRecovery2 } from "./emails/checkout-recovery";
import { TryResultEmail } from "./emails/try-result";
import { UpsellLimit1, UpsellLimit2 } from "./emails/engagement";

const U = "https://app.zaricoach.com/api/email/unsubscribe?email=a%40b.co";

describe("new email templates", () => {
  it("checkout recovery links back to the preselected plan and never offers a discount or trial", async () => {
    const one = await render(React.createElement(CheckoutRecovery1, { firstName: "Jane", planId: "growth", unsubscribeUrl: U }), { plainText: true });
    const two = await render(React.createElement(CheckoutRecovery2, { planId: "growth", unsubscribeUrl: U }), { plainText: true });
    expect(one).toContain("/onboarding/plan?plan=growth");
    expect(one).toContain("$99/month");
    expect(two).toContain("Monthly means monthly");
    expect(two).toMatch(/can i cancel/i);
    for (const text of [one, two]) {
      expect(text.toLowerCase()).not.toMatch(/trial|discount|% off|coupon/);
    }
  });

  it("try result email includes the result and consent/unsubscribe copy", async () => {
    const html = await render(React.createElement(TryResultEmail, {
      tool: "resume-rewrite",
      result: { rewrite: "Grew followers by running a weekly content calendar", why: "Leads with the result." },
      unsubscribeUrl: U,
    }), { plainText: true });
    expect(html).toContain("Grew followers by running a weekly content calendar");
    expect(html).toContain("You asked us to email this result");
    expect(html).toContain("signup?from=try-resume-rewrite");
  });

  it("free-tier upsell talks about Search, not Growth limits", async () => {
    const one = await render(React.createElement(UpsellLimit1, { firstName: "Jane", topFeature: "interview_prep", audience: "free", requiredPlanId: "search", unsubscribeUrl: U }), { plainText: true });
    const two = await render(React.createElement(UpsellLimit2, { audience: "free", unsubscribeUrl: U }), { plainText: true });
    expect(one).toContain("$29/month");
    expect(one).not.toContain("Growth");
    expect(two).toContain("Monthly means monthly");
    const paid = await render(React.createElement(UpsellLimit1, { firstName: "Jane", unsubscribeUrl: U }), { plainText: true });
    expect(paid).toContain("Growth");
  });
});
