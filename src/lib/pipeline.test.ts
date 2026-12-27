import { describe, expect, it } from "vitest";
import { aggregatePipeline, parseRange, samplePipelineRows, stepConversions, type PipelineRawRows } from "./pipeline";

const empty: PipelineRawRows = { visitors: [], sourcedEvents: [], signups: [], activated: [], userEvents: [], accountEvents: [] };

describe("aggregatePipeline", () => {
  it("maps visitor dimensions to the same source keys as users", () => {
    const { sources } = aggregatePipeline({
      ...empty,
      visitors: [
        { utm: "facebook", from_param: null, fb: true, ref_host: null, n: 10 },
        { utm: null, from_param: null, fb: true, ref_host: null, n: 5 },
        { utm: null, from_param: "try-interview-score", fb: false, ref_host: null, n: 3 },
        { utm: null, from_param: null, fb: false, ref_host: "google.com", n: 4 },
        { utm: null, from_param: null, fb: false, ref_host: "zaricoach.com", n: 2 },
        { utm: null, from_param: null, fb: false, ref_host: null, n: 1 },
      ],
    });
    const bySource = Object.fromEntries(sources.map((s) => [s.source, s.metrics.visitors]));
    expect(bySource).toEqual({ facebook: 15, "try-interview-score": 3, "google.com": 4, direct: 3 });
  });

  it("puts each event family into the right metric and totals them", () => {
    const { totals, sources } = aggregatePipeline({
      ...empty,
      sourcedEvents: [
        { event: "try_result", source: "facebook", n: 8, distinct_email: 0 },
        { event: "lead_captured", source: "facebook", n: 5, distinct_email: 4 },
        { event: "lead_captured", source: null, n: 1, distinct_email: 1 },
      ],
      signups: [{ source: "facebook", n: 3 }, { source: "unattributed", n: 2 }],
      activated: [{ source: "facebook", n: 2 }],
      userEvents: [
        { event: "subscription_upgrade_required", source: "facebook", users: 2 },
        { event: "checkout_started", source: "facebook", users: 1 },
      ],
      accountEvents: [
        { event: "checkout_completed", source: "facebook", accounts: 1, renewals: 0, revenue_cents: 0 },
        { event: "subscription_payment_succeeded", source: "facebook", accounts: 1, renewals: 1, revenue_cents: 5800 },
        { event: "subscription_canceled", source: "unattributed", accounts: 1, renewals: 0, revenue_cents: 0 },
      ],
    });
    const fb = sources.find((s) => s.source === "facebook")!;
    expect(fb.metrics).toMatchObject({ tryResults: 8, leads: 4, signups: 3, activated: 2, paywall: 2, checkoutStarted: 1, paid: 1, renewals: 1, churned: 0 });
    expect(fb.revenueCents).toBe(5800);
    expect(sources.find((s) => s.source === "direct")!.metrics.leads).toBe(1);
    expect(totals.metrics).toMatchObject({ signups: 5, leads: 5, churned: 1 });
    expect(totals.revenueCents).toBe(5800);
  });

  it("coerces numeric strings and sorts by visitors", () => {
    const { sources } = aggregatePipeline({
      ...empty,
      visitors: [
        { utm: "a", from_param: null, fb: false, ref_host: null, n: "2" as unknown as number },
        { utm: "b", from_param: null, fb: false, ref_host: null, n: 9 },
      ],
    });
    expect(sources.map((s) => s.source)).toEqual(["b", "a"]);
    expect(sources[1].metrics.visitors).toBe(2);
  });

  it("handles the sample rows without NaN", () => {
    const { totals } = aggregatePipeline(samplePipelineRows());
    for (const value of Object.values(totals.metrics)) expect(Number.isFinite(value)).toBe(true);
  });
});

describe("stepConversions / parseRange", () => {
  it("computes step-to-step ratios and null after an empty step", () => {
    const steps = stepConversions({ visitors: 100, tryResults: 20, leads: 5, signups: 0, activated: 0, paywall: 0, checkoutStarted: 0, paid: 0, renewals: 0, churned: 0 });
    expect(steps[0].fromPrev).toBeNull();
    expect(steps[1].fromPrev).toBeCloseTo(0.2);
    expect(steps[2].fromPrev).toBeCloseTo(0.25);
    expect(steps[4].fromPrev).toBeNull();
  });

  it("only allows 7/30/90 and defaults to 30", () => {
    expect(parseRange("7")).toBe(7);
    expect(parseRange(["90"])).toBe(90);
    expect(parseRange("365")).toBe(30);
    expect(parseRange(undefined)).toBe(30);
  });
});
