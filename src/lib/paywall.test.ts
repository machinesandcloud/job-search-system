import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    appEvent: { create: vi.fn() },
    emailSequenceEnrollment: { findUnique: vi.fn() },
    emailSuppression: { findUnique: vi.fn() },
  },
  enroll: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mocks.prisma, isDatabaseReady: () => true }));
vi.mock("@/lib/email-sequences", () => ({ enroll: mocks.enroll }));

import { recordPaywallHit, shouldEnrollUpsell } from "./paywall";

const hit = { accountId: "a1", userId: "u1", email: "Jane@Example.com", firstName: "Jane", featureName: "mock_interview", reason: "free_preview_used" as const, tier: "free" as const, requiredPlanId: "search" };

describe("paywall", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.appEvent.create.mockResolvedValue({});
    mocks.prisma.emailSequenceEnrollment.findUnique.mockResolvedValue(null);
    mocks.prisma.emailSuppression.findUnique.mockResolvedValue(null);
  });

  it("logs the hit and enrolls upsell_limit with free-tier copy on the first hit", async () => {
    await recordPaywallHit(hit);
    expect(mocks.prisma.appEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventName: "subscription_upgrade_required", userId: "u1", metadataJson: expect.objectContaining({ reason: "free_preview_used", tier: "free" }) }),
    });
    expect(mocks.enroll).toHaveBeenCalledWith("upsell_limit", "jane@example.com", expect.objectContaining({ audience: "free", requiredPlanId: "search", topFeature: "mock_interview" }), expect.any(Date));
  });

  it("never re-enrolls once they have been in upsell_limit", async () => {
    mocks.prisma.emailSequenceEnrollment.findUnique.mockResolvedValue({ id: "enr" });
    await recordPaywallHit(hit);
    expect(mocks.prisma.appEvent.create).toHaveBeenCalled();
    expect(mocks.enroll).not.toHaveBeenCalled();
  });

  it("never throws when the database fails", async () => {
    mocks.prisma.appEvent.create.mockRejectedValue(new Error("db down"));
    mocks.prisma.emailSequenceEnrollment.findUnique.mockRejectedValue(new Error("db down"));
    await expect(recordPaywallHit(hit)).resolves.toBeUndefined();
  });

  it("shouldEnrollUpsell", () => {
    expect(shouldEnrollUpsell({ email: "a@b.co", alreadyEnrolled: false, suppressed: false })).toBe(true);
    expect(shouldEnrollUpsell({ email: "a@b.co", alreadyEnrolled: true, suppressed: false })).toBe(false);
    expect(shouldEnrollUpsell({ email: "a@b.co", alreadyEnrolled: false, suppressed: true })).toBe(false);
    expect(shouldEnrollUpsell({ email: null, alreadyEnrolled: false, suppressed: false })).toBe(false);
  });
});
