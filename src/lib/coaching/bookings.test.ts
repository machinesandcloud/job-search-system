import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    coachBooking: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    coachIncludedSessionUsage: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  },
  logAppEvent: vi.fn(),
  sendBookingConfirmation: vi.fn(),
  sendCoachBookingAlert: vi.fn(),
  sendBookingReminder: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma, isDatabaseReady: () => true }));
vi.mock("@/lib/billing", () => ({ logAppEvent: mocks.logAppEvent }));
vi.mock("@/lib/coaching/service", () => ({ prismaClaimStore: { withLock: vi.fn() }, expireStaleHolds: vi.fn().mockResolvedValue({ count: 0 }) }));
vi.mock("@/lib/coaching/notify", () => ({
  formatWhen: (d: Date) => d.toISOString(),
  sendBookingConfirmation: mocks.sendBookingConfirmation,
  sendCoachBookingAlert: mocks.sendCoachBookingAlert,
  sendBookingReminder: mocks.sendBookingReminder,
}));

import type Stripe from "stripe";
import { cancelBookingByMember, confirmCoachBookingFromCheckout, createPaidBookingCheckout } from "./bookings";
import type { ClaimStore, ClaimTx } from "./claim";
import { getCoachingEntitlements } from "./entitlements";

const START = new Date("2027-01-05T15:00:00Z");
const NOW = new Date("2027-01-01T12:00:00Z");

function booking(over: Record<string, unknown> = {}) {
  return {
    id: "bk1", userId: "u1", accountId: "acc1", kind: "paid", status: "held", startsAt: START, endsAt: new Date(START.getTime() + 45 * 60_000),
    durationMinutes: 45, priceCents: 11900, holdExpiresAt: new Date(NOW.getTime() + 31 * 60_000), confirmationSentAt: null, planAtBooking: "growth",
    user: { email: "m@example.com", firstName: "M" },
    ...over,
  };
}

function session(over: Partial<Stripe.Checkout.Session> = {}) {
  return { id: "cs_1", mode: "payment", payment_status: "paid", payment_intent: "pi_1", metadata: { coachBooking: "true", bookingId: "bk1" }, ...over } as unknown as Stripe.Checkout.Session;
}

function fakeStore(occupants: Array<{ id: string; startsAt: Date; status: string }>) {
  const moveBooking = vi.fn().mockResolvedValue(undefined);
  const tx = {
    listOccupants: vi.fn().mockResolvedValue(occupants),
    getWeeklyCap: vi.fn().mockResolvedValue(10),
    moveBooking,
  } as unknown as ClaimTx;
  const store: ClaimStore = { withLock: (fn) => fn(tx) };
  return { store, moveBooking };
}

describe("webhook booking confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.coachBooking.update.mockResolvedValue({});
  });

  it("confirms a held booking once and sends the confirmation once", async () => {
    mocks.prisma.coachBooking.findUnique.mockResolvedValue(booking());
    mocks.prisma.coachBooking.updateMany
      .mockResolvedValueOnce({ count: 1 }) // held → confirmed
      .mockResolvedValueOnce({ count: 1 }); // confirmationSentAt claim
    const result = await confirmCoachBookingFromCheckout(session(), { now: NOW });
    expect(result).toEqual({ status: "confirmed", bookingId: "bk1" });
    expect(mocks.prisma.coachBooking.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "bk1", status: "held" },
      data: expect.objectContaining({ status: "confirmed", stripePaymentIntentId: "pi_1" }),
    }));
    expect(mocks.sendBookingConfirmation).toHaveBeenCalledTimes(1);

    // Stripe retries the event: idempotent, no second email.
    mocks.prisma.coachBooking.findUnique.mockResolvedValue(booking({ status: "confirmed" }));
    const again = await confirmCoachBookingFromCheckout(session(), { now: NOW });
    expect(again.status).toBe("already");
    expect(mocks.sendBookingConfirmation).toHaveBeenCalledTimes(1);
  });

  it("ignores unpaid sessions", async () => {
    const result = await confirmCoachBookingFromCheckout(session({ payment_status: "unpaid" }), { now: NOW });
    expect(result.status).toBe("unpaid");
    expect(mocks.prisma.coachBooking.findUnique).not.toHaveBeenCalled();
  });

  it("re-claims the original slot when the hold lapsed but the time is still free", async () => {
    mocks.prisma.coachBooking.findUnique.mockResolvedValue(booking({ status: "canceled" }));
    mocks.prisma.coachBooking.updateMany.mockResolvedValue({ count: 1 });
    const { store, moveBooking } = fakeStore([]);
    const result = await confirmCoachBookingFromCheckout(session(), { now: NOW, store });
    expect(result.status).toBe("confirmed");
    expect(moveBooking).toHaveBeenCalledWith("bk1", expect.objectContaining({ activeSlotKey: START.toISOString() }));
  });

  it("never double-books: if someone else took the time, keeps it as paid for rescheduling", async () => {
    mocks.prisma.coachBooking.findUnique.mockResolvedValue(booking({ status: "canceled" }));
    const { store, moveBooking } = fakeStore([{ id: "other", startsAt: START, status: "confirmed" }]);
    const result = await confirmCoachBookingFromCheckout(session(), { now: NOW, store });
    expect(result.status).toBe("needs_reschedule");
    expect(moveBooking).not.toHaveBeenCalled();
    expect(mocks.prisma.coachBooking.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "paid", activeSlotKey: null }) }));
    expect(mocks.sendCoachBookingAlert).toHaveBeenCalled();
  });

  it("reports a missing booking", async () => {
    mocks.prisma.coachBooking.findUnique.mockResolvedValue(null);
    expect((await confirmCoachBookingFromCheckout(session(), { now: NOW })).status).toBe("not_found");
  });
});

describe("paid checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.coachBooking.update.mockResolvedValue({});
  });

  const viewer = (planId: "growth" | "executive" | null) => ({
    userId: "u1", accountId: "acc1", email: "m@example.com", firstName: "M", isStaff: false, planId, entitlements: getCoachingEntitlements(planId),
  });

  function claimingStore() {
    const tx = {
      expireStaleHolds: vi.fn(),
      listWindows: vi.fn().mockResolvedValue([{ weekday: 2, startMinute: 540, endMinute: 720 }]),
      getWeeklyCap: vi.fn().mockResolvedValue(10),
      listOccupants: vi.fn().mockResolvedValue([]),
      hasIncludedUsage: vi.fn().mockResolvedValue(false),
      insertBooking: vi.fn().mockResolvedValue({ id: "bk1" }),
      moveBooking: vi.fn(),
    } as unknown as ClaimTx;
    return { store: { withLock: (fn) => fn(tx) } as ClaimStore, tx };
  }

  it("charges the member price the server resolved, with a 30-minute checkout", async () => {
    const create = vi.fn().mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/x" });
    const { store, tx } = claimingStore();
    const result = await createPaidBookingCheckout({
      viewer: viewer("executive"), startsAt: START, origin: "https://zaricoach.com", stripe: { checkout: { sessions: { create } } } as unknown as Stripe, now: NOW, store,
    });
    expect(result).toMatchObject({ ok: true, bookingId: "bk1", checkoutUrl: "https://checkout.stripe.com/x" });
    expect(tx.insertBooking).toHaveBeenCalledWith(expect.objectContaining({ status: "held", priceCents: 9900, durationMinutes: 45 }));
    const args = create.mock.calls[0][0];
    expect(args.mode).toBe("payment");
    expect(args.line_items[0].price_data.unit_amount).toBe(9900);
    expect(args.metadata).toMatchObject({ coachBooking: "true", bookingId: "bk1", priceTier: "executive" });
    expect(args.expires_at - Math.floor(NOW.getTime() / 1000)).toBe(31 * 60);
  });

  it("non-members pay $149", async () => {
    const create = vi.fn().mockResolvedValue({ id: "cs_1", url: "u" });
    const { store } = claimingStore();
    await createPaidBookingCheckout({ viewer: viewer(null), startsAt: START, origin: "o", stripe: { checkout: { sessions: { create } } } as unknown as Stripe, now: NOW, store });
    expect(create.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(14900);
  });

  it("releases the hold if Stripe fails", async () => {
    const create = vi.fn().mockRejectedValue(new Error("stripe down"));
    mocks.prisma.coachBooking.updateMany.mockResolvedValue({ count: 1 });
    const { store } = claimingStore();
    const result = await createPaidBookingCheckout({ viewer: viewer("growth"), startsAt: START, origin: "o", stripe: { checkout: { sessions: { create } } } as unknown as Stripe, now: NOW, store });
    expect(result.ok).toBe(false);
    expect(mocks.prisma.coachBooking.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "bk1", status: "held" }), data: expect.objectContaining({ status: "canceled", activeSlotKey: null }) }));
  });
});

describe("member cancel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockResolvedValue([]);
  });

  it("24h+ before: cancels and flags a full refund for paid sessions", async () => {
    mocks.prisma.coachBooking.findFirst.mockResolvedValue(booking({ status: "confirmed" }));
    const result = await cancelBookingByMember({ bookingId: "bk1", userId: "u1", now: NOW });
    expect(result).toEqual({ ok: true, refundRequested: true });
    expect(mocks.prisma.coachBooking.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "canceled", refundStatus: "requested", activeSlotKey: null }) }));
  });

  it("inside 24h: refuses", async () => {
    mocks.prisma.coachBooking.findFirst.mockResolvedValue(booking({ status: "confirmed" }));
    const result = await cancelBookingByMember({ bookingId: "bk1", userId: "u1", now: new Date(START.getTime() - 3 * 3_600_000) });
    expect(result.ok).toBe(false);
  });
});
