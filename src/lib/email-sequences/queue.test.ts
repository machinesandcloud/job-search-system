import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    emailSequenceEnrollment: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    emailSuppression: { findMany: vi.fn(), findUnique: vi.fn() },
    appEvent: { create: vi.fn() },
    user: { findUnique: vi.fn() },
  },
  sendEmail: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/resend", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@react-email/render", () => ({ render: vi.fn().mockResolvedValue("<p>x</p>") }));

import { HOURLY_SEQUENCES, getSequenceStepMeta, processSequenceQueue, sendNow } from "./index";

const now = new Date("2026-12-26T12:00:00.000Z");
const due = (over: Record<string, unknown> = {}) => ({
  id: "enr_1",
  email: "jane@example.com",
  sequence: "checkout_recovery",
  step: 0,
  nextSendAt: new Date(now.getTime() - 60_000),
  completedAt: null,
  canceledAt: null,
  metadata: { planId: "search", firstName: "Jane" },
  ...over,
});

describe("sequence queue claiming", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.emailSuppression.findMany.mockResolvedValue([]);
    mocks.prisma.emailSuppression.findUnique.mockResolvedValue(null);
    mocks.prisma.appEvent.create.mockResolvedValue({});
    mocks.prisma.emailSequenceEnrollment.update.mockResolvedValue({});
    mocks.prisma.user.findUnique.mockResolvedValue({ account: { subscription: null } });
    mocks.sendEmail.mockResolvedValue(undefined);
  });

  it("sends and advances when the claim succeeds", async () => {
    mocks.prisma.emailSequenceEnrollment.findMany.mockResolvedValue([due()]);
    mocks.prisma.emailSequenceEnrollment.updateMany.mockResolvedValue({ count: 1 });

    const result = await processSequenceQueue({ sequences: HOURLY_SEQUENCES, now });
    expect(result).toEqual({ sent: 1, errors: 0, skipped: 0 });
    expect(mocks.prisma.emailSequenceEnrollment.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ sequence: { in: ["checkout_recovery"] } }),
    });
    expect(mocks.prisma.emailSequenceEnrollment.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: "enr_1", step: 0, nextSendAt: due().nextSendAt, completedAt: null, canceledAt: null }),
      data: { nextSendAt: expect.any(Date) },
    });
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "jane@example.com", subject: "Your Search plan is one click away." }));
    // second step ~23h later
    const advance = mocks.prisma.emailSequenceEnrollment.update.mock.calls[0][0];
    expect(advance.data.step).toBe(1);
    expect(advance.data.nextSendAt.getTime() - now.getTime()).toBe(Math.round((23 / 24) * 86_400_000));
  });

  it("does not send when another run already claimed the step", async () => {
    mocks.prisma.emailSequenceEnrollment.findMany.mockResolvedValue([due()]);
    mocks.prisma.emailSequenceEnrollment.updateMany.mockResolvedValue({ count: 0 });

    const result = await processSequenceQueue({ now });
    expect(result).toEqual({ sent: 0, errors: 0, skipped: 1 });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("two overlapping runs send once", async () => {
    mocks.prisma.emailSequenceEnrollment.findMany.mockResolvedValue([due()]);
    mocks.prisma.emailSequenceEnrollment.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const [a, b] = await Promise.all([processSequenceQueue({ now }), processSequenceQueue({ now })]);
    expect(a.sent + b.sent).toBe(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("cancels instead of sending recovery when the user has subscribed meanwhile", async () => {
    mocks.prisma.emailSequenceEnrollment.findMany.mockResolvedValue([due()]);
    mocks.prisma.emailSequenceEnrollment.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.user.findUnique.mockResolvedValue({ account: { subscription: { status: "active" } } });

    const result = await processSequenceQueue({ now });
    expect(result.sent).toBe(0);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.prisma.emailSequenceEnrollment.update).toHaveBeenCalledWith({ where: { id: "enr_1" }, data: { canceledAt: now } });
  });

  it("leaves the lease in place on a send error so it retries later", async () => {
    mocks.prisma.emailSequenceEnrollment.findMany.mockResolvedValue([due()]);
    mocks.prisma.emailSequenceEnrollment.updateMany.mockResolvedValue({ count: 1 });
    mocks.sendEmail.mockRejectedValue(new Error("resend down"));
    const result = await processSequenceQueue({ now });
    expect(result).toEqual({ sent: 0, errors: 1, skipped: 0 });
    expect(mocks.prisma.emailSequenceEnrollment.update).not.toHaveBeenCalled();
  });

  it("sendNow claims too, so it cannot race the cron", async () => {
    mocks.prisma.emailSequenceEnrollment.findUnique.mockResolvedValue(due({ sequence: "trial_onboarding" }));
    mocks.prisma.emailSequenceEnrollment.updateMany.mockResolvedValue({ count: 0 });
    await sendNow("trial_onboarding", "jane@example.com");
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("exposes checkout_recovery timing for the admin overview", () => {
    const steps = getSequenceStepMeta("checkout_recovery");
    expect(steps).toHaveLength(2);
    expect(steps[0].delayDays * 24).toBeCloseTo(1);
  });
});
