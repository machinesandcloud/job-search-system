import { describe, expect, it } from "vitest";
import {
  aggregateAds,
  buildLandingBreakdown,
  buildLandingFunnel,
  isEngaged,
  parseFilters,
  startOfDayInZone,
  stepRates,
  worstStep,
  type AdMetrics,
  type SessionRow,
  type UserRow,
} from "./ads-report";
import { demoSessionData } from "./ads-report-demo";

const T0 = new Date("2026-12-29T15:00:00Z");
let seq = 0;
function session(over: Partial<SessionRow> = {}): SessionRow {
  seq++;
  return {
    id: `s${seq}`, visitorId: `v${seq}`, userId: null,
    utmSource: "facebook", utmCampaign: "zari_test1", utmContent: "hook_v1", hasFbclid: true, siteSource: "fb", placement: null,
    device: "mobile", landingPath: "/try/interview-score", firstSeenAt: T0,
    pages: 1, activeMs: 3000, hasActive: true, maxScroll: 10, durationS: 4, exitPath: "/try/interview-score",
    scroll50: false, formStarted: false, focused: false, typed: false, submitted: false, result: false, tryError: false,
    signupCta: false, lead: false, signupClient: false, checkoutClick: false, friction: 0,
    ...over,
  };
}
const user = (id: string, over: Partial<UserRow> = {}): UserRow => ({
  userId: id, createdAt: new Date(T0.getTime() + 300_000), activatedAt: null, checkoutAt: null, paidAt: null, revenueCents: 0, ...over,
});

describe("aggregateAds", () => {
  it("groups campaign → ad and computes each step", () => {
    const sessions = [
      session({ visitorId: "a" }),                                               // bounce
      session({ visitorId: "a", activeMs: 40_000, formStarted: true, maxScroll: 70 }), // same visitor, engaged
      session({ activeMs: 20_000, formStarted: true, result: true, lead: true }),
      session({ activeMs: 60_000, formStarted: true, result: true, signupCta: true, userId: "u1" }),
      session({ utmContent: "ugc_v2", pages: 3, activeMs: 12_000 }),
      session({ utmCampaign: null, utmContent: null, utmSource: "google", hasFbclid: false, siteSource: null }), // not Meta
    ];
    const users = [user("u1", { activatedAt: new Date(T0.getTime() + 400_000), checkoutAt: new Date(T0.getTime() + 500_000), paidAt: new Date(T0.getTime() + 600_000), revenueCents: 2900 })];
    const report = aggregateAds(sessions, users, { device: "all", source: "meta", landing: "all" });
    expect(report.rows).toHaveLength(1);
    const camp = report.rows[0];
    expect(camp.campaign).toBe("zari_test1");
    expect(camp.metrics).toMatchObject({ sessions: 5, visitors: 4, engaged: 4, bounces: 1, scroll50: 1, formStarted: 3, result: 2, lead: 1, signup: 1, activated: 1, checkout: 1, paid: 1, revenueCents: 2900 });
    expect(camp.metrics.medianActiveMs).toBe(20_000);
    expect(camp.children!.map((c) => [c.content, c.metrics.sessions])).toEqual([["hook_v1", 4], ["ugc_v2", 1]]);
    expect(report.totals.metrics.sessions).toBe(5);
    expect(report.exitPages[0]).toEqual({ path: "/try/interview-score", n: 5 });

    const all = aggregateAds(sessions, users, { device: "all", source: "all", landing: "all" });
    expect(all.totals.metrics.sessions).toBe(6);
    expect(all.rows.map((r) => r.campaign)).toContain("(no campaign)");
  });

  it("counts a user once per ad, only after the ad session started", () => {
    const sessions = [
      session({ userId: "u1" }),
      session({ userId: "u1" }),
      session({ userId: "u2", firstSeenAt: new Date(T0.getTime() + 86_400_000) }), // came back after signing up earlier
    ];
    const users = [user("u1", { paidAt: new Date(T0.getTime() + 900_000), revenueCents: 5900 }), user("u2")];
    const m = aggregateAds(sessions, users, { device: "all", source: "meta", landing: "all" }).totals.metrics;
    expect(m.signup).toBe(1);
    expect(m.paid).toBe(1);
    expect(m.revenueCents).toBe(5900);
  });

  it("filters by device and landing page, and sorts", () => {
    const sessions = [session({ device: "desktop" }), session(), session({ landingPath: "/try/resume-rewrite", utmContent: "resume_v1" })];
    const r = aggregateAds(sessions, [], { device: "mobile", source: "meta", landing: "/try/interview-score" });
    expect(r.totals.metrics.sessions).toBe(1);
    expect(r.landingOptions).toEqual(["/try/interview-score", "/try/resume-rewrite"]);
    const sorted = aggregateAds([session({ utmCampaign: "a" }), session({ utmCampaign: "b" }), session({ utmCampaign: "b" })], [], { device: "all", source: "all", landing: "all" }, { key: "sessions", dir: "asc" });
    expect(sorted.rows.map((x) => x.campaign)).toEqual(["a", "b"]);
  });
});

describe("worstStep + step rates", () => {
  const m: AdMetrics = { sessions: 100, visitors: 90, engaged: 60, bounces: 40, medianActiveMs: 1, scroll50: 30, formStarted: 40, result: 10, lead: 3, signup: 6, activated: 4, checkout: 2, paid: 1, revenueCents: 0 };
  it("finds the lowest step-to-step conversion with enough base", () => {
    // result/formStarted = 25% is the lowest with base ≥ 5 (checkout/activated has base 4)
    expect(worstStep(m)).toEqual({ key: "result", from: "formStarted", rate: 0.25 });
  });
  it("returns null without enough traffic", () => {
    expect(worstStep({ ...m, sessions: 3, engaged: 2, formStarted: 1, result: 0, signup: 0, activated: 0, checkout: 0, paid: 0 })).toBeNull();
  });
  it("computes % of sessions and % of previous step", () => {
    expect(stepRates(m, "result")).toEqual({ ofSessions: 0.1, fromPrev: 0.25 });
    expect(stepRates(m, "lead")).toEqual({ ofSessions: 0.03, fromPrev: 0.3 });
    expect(stepRates(m, "scroll50").fromPrev).toBe(0.3);
    expect(stepRates({ ...m, sessions: 0 }, "result").ofSessions).toBeNull();
  });
  it("defines engagement", () => {
    expect(isEngaged({ pages: 1, activeMs: 9000, formStarted: false, result: false, signupCta: false, lead: false })).toBe(false);
    expect(isEngaged({ pages: 2, activeMs: 0, formStarted: false, result: false, signupCta: false, lead: false })).toBe(true);
    expect(isEngaged({ pages: 1, activeMs: 10_000, formStarted: false, result: false, signupCta: false, lead: false })).toBe(true);
    expect(isEngaged({ pages: 1, activeMs: 0, formStarted: true, result: false, signupCta: false, lead: false })).toBe(true);
  });
});

describe("landing funnel + breakdown", () => {
  it("builds the step funnel", () => {
    const steps = buildLandingFunnel([
      session(),
      session({ activeMs: 30_000, focused: true, formStarted: true }),
      session({ activeMs: 30_000, focused: true, formStarted: true, typed: true, submitted: true, result: true, signupCta: true, userId: "u1" }),
    ], [user("u1")]);
    expect(steps.map((s) => s.value)).toEqual([3, 2, 2, 1, 1, 1, 1, 1]);
    expect(steps[3]).toMatchObject({ key: "typed", ofFirst: 1 / 3, fromPrev: 0.5 });
    expect(steps[0].fromPrev).toBeNull();
  });
  it("turns grouped event rows into sections, CTAs, field drop-off and problems", () => {
    const bd = buildLandingBreakdown(200, [
      { type: "section_view", k: "pricing", v: null, n: 60, sessions: 50 },
      { type: "section_view", k: "hero", v: null, n: 200, sessions: 190 },
      { type: "click", k: "try-submit", v: "true", n: 90, sessions: 70 },
      { type: "click", k: "Some text", v: "false", n: 5, sessions: 5 },
      { type: "field_focus", k: "try.answer", v: null, n: 120, sessions: 100 },
      { type: "field_input", k: "try.answer", v: null, n: 70, sessions: 70 },
      { type: "try_submit", k: "interview-score", v: "50-149", n: 40, sessions: 40 },
      { type: "try_result", k: "interview-score", v: "6-7", n: 30, sessions: 30 },
      { type: "try_error", k: "rate_limit", v: null, n: 4, sessions: 3 },
      { type: "field_error", k: "try-email.email", v: "invalid", n: 2, sessions: 2 },
    ], [{ bucket: "0-24", n: 50 }, { bucket: "100", n: 50 }], []);
    expect(bd.sections.map((s) => [s.k, s.share])).toEqual([["hero", 0.95], ["pricing", 0.25]]);
    expect(bd.ctas[0]).toMatchObject({ k: "try-submit", tracked: true, ctr: 0.35 });
    expect(bd.ctas[1].tracked).toBe(false);
    expect(bd.fields[0]).toMatchObject({ k: "try.answer", focused: 100, typed: 70 });
    expect(bd.fields[0].dropOff).toBeCloseTo(0.3);
    expect(bd.problems.map((p) => p.k)).toEqual(["rate_limit", "try-email.email · invalid"]);
    expect(bd.scroll.map((s) => s.share)).toEqual([0.5, 0, 0, 0, 0.5]);
  });
});

describe("filters + time", () => {
  it("parses filters with safe defaults", () => {
    expect(parseFilters({})).toEqual({ range: "7d", device: "all", source: "meta", landing: "all" });
    expect(parseFilters({ range: "today", device: "mobile", source: "all", landing: "/try/resume-rewrite" })).toEqual({ range: "today", device: "mobile", source: "all", landing: "/try/resume-rewrite" });
    expect(parseFilters({ range: "1y", device: "fridge", landing: "javascript:alert(1)" })).toEqual({ range: "7d", device: "all", source: "meta", landing: "all" });
  });
  it("finds local midnight in the report time zone", () => {
    const d = startOfDayInZone(new Date("2026-12-30T03:30:00Z"), "America/New_York"); // 22:30 on the 29th in New York
    expect(d.toISOString()).toBe("2026-12-29T05:00:00.000Z");
    expect(startOfDayInZone(new Date("2026-12-30T12:00:00Z"), "UTC").toISOString()).toBe("2026-12-30T00:00:00.000Z");
  });
  it("demo data runs through the same aggregation", () => {
    const { sessions, users } = demoSessionData(new Date("2026-12-30T12:00:00Z"));
    const r = aggregateAds(sessions, users, { device: "all", source: "meta", landing: "all" });
    expect(r.totals.metrics.sessions).toBe(1400);
    expect(r.rows.length).toBe(2);
    expect(r.totals.metrics.paid).toBeGreaterThan(0);
  });
});
