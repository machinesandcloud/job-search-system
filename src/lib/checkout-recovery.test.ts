import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    emailSequenceEnrollment: { findUnique: vi.fn() },
    emailSuppression: { findUnique: vi.fn() },
    appEvent: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
  enroll: vi.fn(),
  cancelMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma, isDatabaseReady: () => true }));
vi.mock("@/lib/email-sequences", () => ({ enroll: mocks.enroll, cancelMany: mocks.cancelMany }));

import {
  ABANDON_AFTER_MS,
  cancelCheckoutRecovery,
  decideRecoveryEnrollment,
  enrollCheckoutRecovery,
  pickAbandonedCheckouts,
  sweepAbandonedCheckouts,
} from "./checkout-recovery";

const now = new Date("2026-12-26T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("decideRecoveryEnrollment", () => {
  const base = { email: "a@b.co", subscriptionStatus: null, suppressed: false, existing: null, sessionId: "cs_1", abandonedAt: hoursAgo(3), now };

  it("enrolls with the first email due now when the 1h mark has passed", () => {
    expect(decideRecoveryEnrollment(base)).toEqual({ action: "enroll", firstSendAt: now });
  });

  it("schedules the first email 1h after abandonment when it is still in the future", () => {
    const abandonedAt = new Date(now.getTime() - 10 * 60_000);
    const decision = decideRecoveryEnrollment({ ...base, abandonedAt });
    expect(decision).toEqual({ action: "enroll", firstSendAt: new Date(abandonedAt.getTime() + ABANDON_AFTER_MS) });
  });

  it("skips subscribed, suppressed and email-less users", () => {
    expect(decideRecoveryEnrollment({ ...base, subscriptionStatus: "active" })).toMatchObject({ reason: "subscribed" });
    expect(decideRecoveryEnrollment({ ...base, subscriptionStatus: "trialing" })).toMatchObject({ reason: "subscribed" });
    expect(decideRecoveryEnrollment({ ...base, suppressed: true })).toMatchObject({ reason: "suppressed" });
    expect(decideRecoveryEnrollment({ ...base, email: null })).toMatchObject({ reason: "no_email" });
  });

  it("never enrolls the same checkout session twice (sweep then Stripe expiry)", () => {
    const existing = { createdAt: hoursAgo(30), updatedAt: hoursAgo(2), completedAt: hoursAgo(2), canceledAt: null, metadata: { sessionId: "cs_1" } };
    expect(decideRecoveryEnrollment({ ...base, existing })).toMatchObject({ reason: "same_session" });
  });

  it("skips while a recovery is running and during the cooldown after one", () => {
    const running = { createdAt: hoursAgo(5), updatedAt: hoursAgo(5), completedAt: null, canceledAt: null, metadata: { sessionId: "cs_0" } };
    expect(decideRecoveryEnrollment({ ...base, existing: running })).toMatchObject({ reason: "in_progress" });
    const recent = { ...running, completedAt: hoursAgo(48), updatedAt: hoursAgo(48) };
    expect(decideRecoveryEnrollment({ ...base, existing: recent })).toMatchObject({ reason: "cooldown" });
    const old = { ...running, completedAt: hoursAgo(24 * 20), updatedAt: hoursAgo(24 * 20) };
    expect(decideRecoveryEnrollment({ ...base, existing: old })).toMatchObject({ action: "enroll" });
  });
});

describe("pickAbandonedCheckouts", () => {
  it("keeps the latest start per user, older than 1h, with no later completion", () => {
    const started = [
      { userId: "u1", accountId: "a1", createdAt: hoursAgo(5), sessionId: "cs_old", planId: "search", billing: "monthly" },
      { userId: "u1", accountId: "a1", createdAt: hoursAgo(3), sessionId: "cs_new", planId: "growth", billing: "monthly" },
      { userId: "u2", accountId: "a2", createdAt: hoursAgo(4), sessionId: "cs_paid", planId: "search", billing: "monthly" },
      { userId: "u3", accountId: "a3", createdAt: hoursAgo(0.5), sessionId: "cs_fresh", planId: "search", billing: "monthly" },
      { userId: null, accountId: "a4", createdAt: hoursAgo(4), sessionId: "cs_anon", planId: null, billing: null },
      { userId: "u5", accountId: "a5", createdAt: hoursAgo(4), sessionId: "cs_retry", planId: "search", billing: "monthly" },
    ];
    const completed = [
      { accountId: "a2", createdAt: hoursAgo(3.5) },
      { accountId: "a5", createdAt: hoursAgo(10) }, // paid before, then started again and left
    ];
    const picked = pickAbandonedCheckouts({ started, completed, now });
    expect(picked.map((p) => p.sessionId).sort()).toEqual(["cs_new", "cs_retry"]);
  });
});

describe("enrollCheckoutRecovery / cancel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.emailSequenceEnrollment.findUnique.mockResolvedValue(null);
    mocks.prisma.emailSuppression.findUnique.mockResolvedValue(null);
  });

  it("enrolls checkout_recovery with plan metadata and the computed first send time", async () => {
    const decision = await enrollCheckoutRecovery({
      email: " Jane@Example.com ",
      firstName: "Jane",
      planId: "growth",
      sessionId: "cs_1",
      abandonedAt: hoursAgo(3),
      trigger: "sweep",
      now,
    });
    expect(decision.action).toBe("enroll");
    expect(mocks.enroll).toHaveBeenCalledWith(
      "checkout_recovery",
      "jane@example.com",
      expect.objectContaining({ firstName: "Jane", planId: "growth", sessionId: "cs_1", trigger: "sweep" }),
      now,
    );
  });

  it("does not enroll a suppressed address", async () => {
    mocks.prisma.emailSuppression.findUnique.mockResolvedValue({ email: "jane@example.com" });
    const decision = await enrollCheckoutRecovery({ email: "jane@example.com", abandonedAt: hoursAgo(3), trigger: "stripe_expired", now });
    expect(decision).toMatchObject({ reason: "suppressed" });
    expect(mocks.enroll).not.toHaveBeenCalled();
  });

  it("falls back to the search plan for unknown plan ids", async () => {
    await enrollCheckoutRecovery({ email: "a@b.co", planId: "default", abandonedAt: hoursAgo(3), trigger: "sweep", now });
    expect(mocks.enroll).toHaveBeenCalledWith("checkout_recovery", "a@b.co", expect.objectContaining({ planId: "search" }), now);
  });

  it("cancels recovery and the free paywall upsell for each distinct email", async () => {
    mocks.cancelMany.mockResolvedValue(undefined);
    await cancelCheckoutRecovery("A@b.co", "a@b.co", null, "c@d.co");
    expect(mocks.cancelMany).toHaveBeenCalledTimes(2);
    expect(mocks.cancelMany).toHaveBeenCalledWith("a@b.co", ["checkout_recovery", "upsell_limit"]);
    expect(mocks.cancelMany).toHaveBeenCalledWith("c@d.co", ["checkout_recovery", "upsell_limit"]);
  });
});

describe("sweepAbandonedCheckouts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.emailSequenceEnrollment.findUnique.mockResolvedValue(null);
    mocks.prisma.emailSuppression.findUnique.mockResolvedValue(null);
  });

  it("batches lookups and enrolls only unpaid, unsubscribed users", async () => {
    mocks.prisma.appEvent.findMany
      .mockResolvedValueOnce([
        { userId: "u1", accountId: "a1", createdAt: hoursAgo(2), metadataJson: { sessionId: "cs_1", requestedPlanId: "search", billing: "monthly" } },
        { userId: "u2", accountId: "a2", createdAt: hoursAgo(2), metadataJson: { sessionId: "cs_2", requestedPlanId: "growth" } },
      ])
      .mockResolvedValueOnce([]);
    mocks.prisma.user.findMany.mockResolvedValue([
      { id: "u1", email: "one@x.co", firstName: "One", account: { subscription: null } },
      { id: "u2", email: "two@x.co", firstName: "Two", account: { subscription: { status: "active" } } },
    ]);

    const result = await sweepAbandonedCheckouts(now);
    expect(result).toEqual({ candidates: 2, enrolled: 1, skipped: 1 });
    expect(mocks.prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.enroll).toHaveBeenCalledTimes(1);
    expect(mocks.enroll).toHaveBeenCalledWith("checkout_recovery", "one@x.co", expect.objectContaining({ sessionId: "cs_1" }), now);
  });
});
