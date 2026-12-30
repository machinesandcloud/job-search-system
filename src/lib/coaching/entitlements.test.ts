import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentSubscriptionAccess: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: {}, isDatabaseReady: () => true }));
vi.mock("@/lib/billing", () => ({
  getCurrentSubscriptionAccess: mocks.getCurrentSubscriptionAccess,
  canAccessSubscriptionStatus: (s?: string | null) => s === "active" || s === "trialing",
  getPricingCatalogPlanId: (name?: string | null) => {
    const n = `${name || ""}`.toLowerCase();
    if (n.includes("search")) return "search";
    if (n.includes("growth")) return "growth";
    if (n.includes("executive")) return "executive";
    return null;
  },
}));

import {
  COACH_REVIEW_CAP_PER_MONTH,
  canMemberChangeBooking,
  getCoachingEntitlements,
  getSessionPriceCents,
  getSessionStripePriceId,
  reviewsRemaining,
} from "./entitlements";
import { planIdFromSubscription, resolveCoachingViewer } from "./service";

describe("coaching entitlements", () => {
  it("Search and free accounts: AI only, book at $149", () => {
    for (const plan of ["search", null] as const) {
      const e = getCoachingEntitlements(plan);
      expect(e.canMessageCoach).toBe(false);
      expect(e.reviewCapPerMonth).toBe(0);
      expect(e.includedSessionsPerMonth).toBe(0);
      expect(e.sessionPriceCents).toBe(14900);
      expect(e.canBookPaidSession).toBe(true);
    }
  });

  it("Growth: coach messages, 4 reviews, $119 sessions, no priority", () => {
    const e = getCoachingEntitlements("growth");
    expect(e).toMatchObject({ canMessageCoach: true, reviewCapPerMonth: COACH_REVIEW_CAP_PER_MONTH, includedSessionsPerMonth: 0, priorityReplies: false, sessionPriceCents: 11900 });
    expect(COACH_REVIEW_CAP_PER_MONTH).toBe(4);
  });

  it("Executive: everything in Growth + 1 included session, priority, $99 extra sessions", () => {
    const e = getCoachingEntitlements("executive");
    expect(e).toMatchObject({ canMessageCoach: true, reviewCapPerMonth: 4, includedSessionsPerMonth: 1, priorityReplies: true, sessionPriceCents: 9900, sessionPriceTier: "executive" });
  });

  it("member price follows the plan", () => {
    expect([null, "search", "growth", "executive"].map((p) => getSessionPriceCents(p as never))).toEqual([14900, 14900, 11900, 9900]);
  });

  it("uses a configured Stripe price per tier, else inline price_data", () => {
    const env = { STRIPE_PRICE_ID_SESSION_GROWTH: "price_growth_session" };
    expect(getSessionStripePriceId("growth", env)).toBe("price_growth_session");
    expect(getSessionStripePriceId("standard", env)).toBeNull();
    expect(getSessionStripePriceId("executive", env)).toBeNull();
  });

  it("review counter never goes negative", () => {
    expect(reviewsRemaining({ cap: 4, used: 1, pending: 0 })).toBe(3);
    expect(reviewsRemaining({ cap: 4, used: 3, pending: 2 })).toBe(0);
  });

  it("members can change a session only 24h+ before it starts", () => {
    const now = new Date("2027-01-04T12:00:00Z");
    expect(canMemberChangeBooking(new Date("2027-01-05T12:00:00Z"), now)).toBe(true);
    expect(canMemberChangeBooking(new Date("2027-01-05T11:59:00Z"), now)).toBe(false);
  });
});

describe("server-side plan resolution", () => {
  beforeEach(() => vi.clearAllMocks());

  it("only active/trialing subscriptions grant coaching", () => {
    expect(planIdFromSubscription({ status: "active", planName: "Growth Monthly" })).toBe("growth");
    expect(planIdFromSubscription({ status: "past_due", planName: "Executive Monthly" })).toBeNull();
    expect(planIdFromSubscription({ status: "canceled", planName: "Growth Monthly" })).toBeNull();
    expect(planIdFromSubscription(null)).toBeNull();
  });

  it("resolves the viewer's entitlements from their subscription, not the request", async () => {
    mocks.getCurrentSubscriptionAccess.mockResolvedValue({
      ok: true,
      user: { id: "u1", email: "a@b.co", firstName: "A", role: "member" },
      account: { id: "acc1" },
      subscription: { status: "active", planName: "Executive Monthly", stripePriceId: null },
    });
    const viewer = await resolveCoachingViewer();
    expect(viewer?.planId).toBe("executive");
    expect(viewer?.entitlements.includedSessionsPerMonth).toBe(1);
  });

  it("lapsed subscription falls back to non-member pricing", async () => {
    mocks.getCurrentSubscriptionAccess.mockResolvedValue({
      ok: true,
      user: { id: "u1", email: "a@b.co", firstName: "A", role: "member" },
      account: { id: "acc1" },
      subscription: { status: "unpaid", planName: "Growth Monthly", stripePriceId: null },
    });
    const viewer = await resolveCoachingViewer();
    expect(viewer?.planId).toBeNull();
    expect(viewer?.entitlements.canMessageCoach).toBe(false);
    expect(viewer?.entitlements.sessionPriceCents).toBe(14900);
  });

  it("no signed-in user (or fail-open with no user) means no viewer", async () => {
    mocks.getCurrentSubscriptionAccess.mockResolvedValue({ ok: false, status: 401 });
    expect(await resolveCoachingViewer()).toBeNull();
    mocks.getCurrentSubscriptionAccess.mockResolvedValue({ ok: true, user: null, account: null, subscription: null });
    expect(await resolveCoachingViewer()).toBeNull();
  });
});
