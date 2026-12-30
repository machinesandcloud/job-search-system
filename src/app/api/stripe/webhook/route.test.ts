import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    stripeEvent: {
      findUnique: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    subscription: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    account: {
      update: vi.fn(),
      findFirst: vi.fn(),
    },
    user: {
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
  },
  getStripeClient: vi.fn(),
  buildSubscriptionSnapshot: vi.fn(),
  canAccessSubscriptionStatus: vi.fn(),
  isPaymentIssueSubscriptionStatus: vi.fn(),
  logAppEvent: vi.fn(),
  mapStripeStatusToAccountStatus: vi.fn(),
  syncMvpUserToBillingIdentity: vi.fn(),
  syncStripeSubscriptionToAccount: vi.fn(),
  syncUsersForAccountPlan: vi.fn(),
  mapStripePlanTier: vi.fn(),
  isDatabaseReady: vi.fn().mockReturnValue(true),
  enrollCheckoutRecovery: vi.fn(),
  cancelCheckoutRecovery: vi.fn(),
  confirmCoachBookingFromCheckout: vi.fn(),
  releaseHold: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: mocks.prisma,
  isDatabaseReady: () => mocks.isDatabaseReady(),
}));

vi.mock("@/lib/stripe", () => ({
  getStripeClient: mocks.getStripeClient,
}));

vi.mock("@/lib/billing", () => ({
  canAccessSubscriptionStatus: mocks.canAccessSubscriptionStatus,
  isPaymentIssueSubscriptionStatus: mocks.isPaymentIssueSubscriptionStatus,
  logAppEvent: mocks.logAppEvent,
  mapStripeStatusToAccountStatus: mocks.mapStripeStatusToAccountStatus,
  syncMvpUserToBillingIdentity: mocks.syncMvpUserToBillingIdentity,
}));

vi.mock("@/lib/subscription-sync", () => ({
  syncStripeSubscriptionToAccount: mocks.syncStripeSubscriptionToAccount,
  syncUsersForAccountPlan: mocks.syncUsersForAccountPlan,
  mapStripePlanTier: mocks.mapStripePlanTier,
}));

vi.mock("@/lib/zoho-engine", () => ({
  onSubscriptionChanged: vi.fn(),
  onUserChurned: vi.fn(),
  onPaymentFailed: vi.fn(),
  onPaymentRecovered: vi.fn(),
  onTrialEnding: vi.fn(),
}));

vi.mock("@/lib/referral", () => ({
  processReferralConversion: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/checkout-recovery", () => ({
  enrollCheckoutRecovery: mocks.enrollCheckoutRecovery,
  cancelCheckoutRecovery: mocks.cancelCheckoutRecovery,
}));

vi.mock("@/lib/coaching/bookings", () => ({
  confirmCoachBookingFromCheckout: mocks.confirmCoachBookingFromCheckout,
  releaseHold: mocks.releaseHold,
}));

import { POST } from "./route";

describe("stripe webhook route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isDatabaseReady.mockReturnValue(true);
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    mocks.canAccessSubscriptionStatus.mockImplementation((status?: string | null) =>
      ["active", "trialing"].includes(String(status || "").toLowerCase())
    );
    mocks.isPaymentIssueSubscriptionStatus.mockImplementation((status?: string | null) =>
      ["past_due", "unpaid"].includes(String(status || "").toLowerCase())
    );
    mocks.mapStripeStatusToAccountStatus.mockImplementation((status?: string | null) => status || "incomplete");
    mocks.prisma.stripeEvent.create.mockResolvedValue({ stripeEventId: "evt_test" });
    mocks.prisma.stripeEvent.update.mockResolvedValue({});
    mocks.prisma.subscription.upsert.mockResolvedValue({
      planName: "Pro Monthly",
      stripePriceId: "price_pro_monthly",
    });
    mocks.prisma.account.update.mockResolvedValue({});
    mocks.prisma.user.updateMany.mockResolvedValue({});
    mocks.syncStripeSubscriptionToAccount.mockResolvedValue({
      record: { planName: "Pro Monthly", stripePriceId: "price_pro_monthly" },
      ready: true,
    });
    mocks.mapStripePlanTier.mockReturnValue("pro");
  });

  it("is idempotent for already processed events", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue({ stripeEventId: "evt_done", status: "processed" });
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_done",
          type: "invoice.payment_succeeded",
          data: { object: {} },
        }),
      },
    });

    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ received: true, duplicate: true });
    expect(mocks.prisma.stripeEvent.create).not.toHaveBeenCalled();
  });

  it("marks failed payments as past_due", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.prisma.subscription.findUnique.mockResolvedValue({ accountId: "account_1" });

    const stripe = {
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_failed",
          type: "invoice.payment_failed",
          data: {
            object: {
              id: "in_123",
              customer: "cus_123",
              amount_due: 1900,
              amount_paid: 0,
              parent: {
                subscription_details: {
                  subscription: "sub_123",
                },
              },
            },
          },
        }),
      },
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: "sub_123",
          customer: "cus_123",
          status: "active",
          cancel_at_period_end: false,
          canceled_at: null,
          trial_end: null,
          items: {
            data: [
              {
                current_period_start: 1711929600,
                current_period_end: 1714521600,
                price: { id: "price_pro_monthly" },
              },
            ],
          },
        }),
      },
    };

    mocks.getStripeClient.mockReturnValue(stripe);

    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.syncStripeSubscriptionToAccount).toHaveBeenCalledWith(
      "account_1",
      expect.objectContaining({ id: "sub_123" }),
      expect.objectContaining({
        status: "past_due",
        paymentIssue: true,
      })
    );
  });

  it("marks deleted subscriptions as canceled", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.prisma.subscription.findUnique.mockResolvedValue({ accountId: "account_1" });

    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_deleted",
          type: "customer.subscription.deleted",
          data: {
            object: {
              id: "sub_123",
              customer: "cus_123",
              status: "canceled",
              metadata: {},
              cancel_at_period_end: false,
              canceled_at: 1711929600,
              trial_end: null,
              items: {
                data: [
                  {
                    current_period_start: 1711929600,
                    current_period_end: 1714521600,
                    price: { id: "price_pro_monthly" },
                  },
                ],
              },
            },
          },
        }),
      },
    });

    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.syncStripeSubscriptionToAccount).toHaveBeenCalledWith(
      "account_1",
      expect.objectContaining({ id: "sub_123" }),
      expect.objectContaining({
        status: "canceled",
        paymentIssue: false,
      })
    );
  });

  it("returns 400 when stripe-signature header is missing", async () => {
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        body: "{}",
      })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/signature/i);
  });

  it("returns 400 when STRIPE_WEBHOOK_SECRET is not configured", async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/signature/i);
  });

  it("returns 400 when webhook signature is invalid", async () => {
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockImplementation(() => {
          throw new Error("No signatures found matching the expected signature for payload.");
        }),
      },
    });
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "bad_sig" },
        body: "{}",
      })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/invalid signature/i);
  });

  it("returns 503 when the database is not ready", async () => {
    mocks.isDatabaseReady.mockReturnValue(false);
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toMatch(/database/i);
  });

  it("returns 200 with skipped:true for unhandled event types", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_unknown",
          type: "payment_intent.created",
          data: { object: {} },
        }),
      },
    });
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.received).toBe(true);
    expect(body.skipped).toBe(true);
  });

  it("records event as failed and returns 500 when processing throws", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.prisma.subscription.findUnique.mockResolvedValue({ accountId: "account_1" });
    mocks.syncStripeSubscriptionToAccount.mockRejectedValue(new Error("Sync failure"));
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_err",
          type: "customer.subscription.deleted",
          data: {
            object: {
              id: "sub_err",
              customer: "cus_err",
              status: "canceled",
              metadata: {},
              cancel_at_period_end: false,
              canceled_at: null,
              trial_end: null,
              items: { data: [{ current_period_start: 0, current_period_end: 0, price: { id: "price_1" } }] },
            },
          },
        }),
      },
    });
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );
    expect(response.status).toBe(500);
    expect(mocks.prisma.stripeEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "failed" }),
      })
    );
  });

  it("processes subscription.updated and syncs the account", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.prisma.subscription.findUnique.mockResolvedValue({ accountId: "account_1" });
    mocks.prisma.user.findFirst.mockResolvedValue(null);
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_updated",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_123",
              customer: "cus_123",
              status: "active",
              metadata: {},
              cancel_at_period_end: false,
              canceled_at: null,
              trial_end: null,
              items: { data: [{ current_period_start: 0, current_period_end: 0, price: { id: "price_pro_monthly" } }] },
            },
          },
        }),
      },
    });
    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      })
    );
    expect(response.status).toBe(200);
    expect(mocks.syncStripeSubscriptionToAccount).toHaveBeenCalledWith(
      "account_1",
      expect.objectContaining({ id: "sub_123" }),
      expect.objectContaining({ status: undefined })
    );
  });

  describe("meta conversions api", () => {
    function req() {
      return new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      });
    }

    it("sends CAPI Purchase with the checkout's event id and Stripe amount", async () => {
      process.env.META_PIXEL_ID = "px_1";
      process.env.META_CAPI_ACCESS_TOKEN = "tok_1";
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
      mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
      mocks.getStripeClient.mockReturnValue({
        webhooks: {
          constructEvent: vi.fn().mockReturnValue({
            id: "evt_checkout",
            created: 1700000000,
            type: "checkout.session.completed",
            data: {
              object: {
                id: "cs_test_1",
                mode: "subscription",
                amount_total: 9900,
                currency: "usd",
                customer: "cus_1",
                subscription: null,
                customer_details: { email: "Jane@Example.com" },
                metadata: { accountId: "acct_1", meta_event_id: "purchase_uuid1", meta_fbp: "fb.1.1.2", requestedPlanId: "growth", billing: "monthly" },
              },
            },
          }),
        },
      });
      try {
        const response = await POST(req());
        expect(response.status).toBe(200);
        const metaCall = fetchSpy.mock.calls.find(([url]) => String(url).includes("graph.facebook.com"));
        expect(metaCall).toBeDefined();
        const body = JSON.parse(String((metaCall![1] as RequestInit).body));
        expect(body.data[0]).toMatchObject({
          event_name: "Purchase",
          event_id: "purchase_uuid1",
          action_source: "website",
          custom_data: { value: 99, currency: "USD" },
          user_data: { fbp: "fb.1.1.2" },
        });
      } finally {
        fetchSpy.mockRestore();
        delete process.env.META_PIXEL_ID;
        delete process.env.META_CAPI_ACCESS_TOKEN;
      }
    });

    it("still processes the webhook when Meta is unreachable", async () => {
      process.env.META_PIXEL_ID = "px_1";
      process.env.META_CAPI_ACCESS_TOKEN = "tok_1";
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
      mocks.getStripeClient.mockReturnValue({
        webhooks: {
          constructEvent: vi.fn().mockReturnValue({
            id: "evt_checkout2",
            created: 1700000000,
            type: "checkout.session.completed",
            data: { object: { id: "cs_test_2", mode: "subscription", customer: "cus_1", subscription: null, metadata: { accountId: "acct_1" } } },
          }),
        },
      });
      try {
        const response = await POST(req());
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({ received: true });
      } finally {
        fetchSpy.mockRestore();
        warn.mockRestore();
        delete process.env.META_PIXEL_ID;
        delete process.env.META_CAPI_ACCESS_TOKEN;
      }
    });

    it("makes no Meta call when env is unset", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
      mocks.getStripeClient.mockReturnValue({
        webhooks: {
          constructEvent: vi.fn().mockReturnValue({
            id: "evt_checkout3",
            created: 1700000000,
            type: "checkout.session.completed",
            data: { object: { id: "cs_test_3", mode: "subscription", customer: "cus_1", subscription: null, metadata: { accountId: "acct_1" } } },
          }),
        },
      });
      try {
        const response = await POST(req());
        expect(response.status).toBe(200);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  it("enrolls checkout recovery when a subscription checkout expires for a known user", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: "user_1",
      email: "jane@example.com",
      firstName: "Jane",
      accountId: "account_1",
      account: { subscription: null },
    });
    mocks.enrollCheckoutRecovery.mockResolvedValue({ action: "enroll", firstSendAt: new Date() });
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_expired",
          type: "checkout.session.expired",
          created: 1_800_000_000,
          data: {
            object: {
              id: "cs_expired",
              mode: "subscription",
              created: 1_799_913_600,
              client_reference_id: "account_1",
              metadata: { userId: "user_1", accountId: "account_1", requestedPlanId: "search", billing: "monthly" },
            },
          },
        }),
      },
    });

    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "sig" }, body: "{}" })
    );

    expect(response.status).toBe(200);
    expect(mocks.enrollCheckoutRecovery).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "jane@example.com",
        planId: "search",
        sessionId: "cs_expired",
        trigger: "stripe_expired",
        abandonedAt: new Date(1_799_913_600 * 1000),
      })
    );
    expect(mocks.logAppEvent).toHaveBeenCalledWith(
      "checkout_expired",
      expect.objectContaining({ accountId: "account_1", metadataJson: expect.objectContaining({ recovery: "enrolled" }) })
    );
  });

  it("does not enroll recovery for an expired checkout with no known user", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_expired_anon",
          type: "checkout.session.expired",
          created: 1_800_000_000,
          data: { object: { id: "cs_anon", mode: "subscription", metadata: {} } },
        }),
      },
    });

    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "sig" }, body: "{}" })
    );

    expect(response.status).toBe(200);
    expect(mocks.enrollCheckoutRecovery).not.toHaveBeenCalled();
  });

  it("cancels checkout recovery when a subscription checkout completes", async () => {
    mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
    mocks.prisma.user.findFirst.mockResolvedValue({ email: "owner@example.com" });
    mocks.getStripeClient.mockReturnValue({
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          id: "evt_completed_recovery",
          type: "checkout.session.completed",
          created: 1_800_000_000,
          data: {
            object: {
              id: "cs_done",
              mode: "subscription",
              customer: "cus_1",
              subscription: null,
              customer_details: { email: "Jane@Example.com" },
              metadata: { accountId: "account_1", userId: "user_1", attr_source: "facebook" },
            },
          },
        }),
      },
    });

    const response = await POST(
      new Request("http://localhost:3000/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "sig" }, body: "{}" })
    );

    expect(response.status).toBe(200);
    expect(mocks.cancelCheckoutRecovery).toHaveBeenCalledWith("owner@example.com", "Jane@Example.com");
    expect(mocks.logAppEvent).toHaveBeenCalledWith(
      "checkout_completed",
      expect.objectContaining({ metadataJson: expect.objectContaining({ source: "facebook" }) })
    );
  });

  describe("1:1 coaching bookings", () => {
    const coachReq = () =>
      new Request("http://localhost:3000/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "sig" }, body: "{}" });

    it("confirms the booking on checkout.session.completed and never treats it as a subscription", async () => {
      mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
      mocks.confirmCoachBookingFromCheckout.mockResolvedValue({ status: "confirmed", bookingId: "bk1" });
      const session = { id: "cs_coach", mode: "payment", payment_status: "paid", amount_total: 11900, metadata: { coachBooking: "true", bookingId: "bk1", accountId: "acct_1", userId: "user_1" } };
      mocks.getStripeClient.mockReturnValue({
        webhooks: { constructEvent: vi.fn().mockReturnValue({ id: "evt_coach", created: 1700000000, type: "checkout.session.completed", data: { object: session } }) },
      });
      const response = await POST(coachReq());
      expect(response.status).toBe(200);
      expect(mocks.confirmCoachBookingFromCheckout).toHaveBeenCalledWith(expect.objectContaining({ id: "cs_coach" }));
      expect(mocks.syncStripeSubscriptionToAccount).not.toHaveBeenCalled();
      expect(mocks.logAppEvent).toHaveBeenCalledWith("coach_booking_paid", expect.objectContaining({ accountId: "acct_1" }));
      expect(mocks.prisma.stripeEvent.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "processed" }) }));
    });

    it("marks the event failed (so Stripe retries) when the booking is unknown", async () => {
      mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
      mocks.confirmCoachBookingFromCheckout.mockResolvedValue({ status: "not_found", bookingId: "bk_missing" });
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mocks.getStripeClient.mockReturnValue({
        webhooks: { constructEvent: vi.fn().mockReturnValue({ id: "evt_coach2", type: "checkout.session.completed", data: { object: { id: "cs_x", mode: "payment", metadata: { coachBooking: "true", bookingId: "bk_missing" } } } }) },
      });
      const response = await POST(coachReq());
      errorSpy.mockRestore();
      expect(response.status).toBe(500);
    });

    it("releases the hold when the booking checkout expires", async () => {
      mocks.prisma.stripeEvent.findUnique.mockResolvedValue(null);
      mocks.getStripeClient.mockReturnValue({
        webhooks: { constructEvent: vi.fn().mockReturnValue({ id: "evt_coach3", type: "checkout.session.expired", data: { object: { id: "cs_y", mode: "payment", metadata: { coachBooking: "true", bookingId: "bk2" } } } }) },
      });
      const response = await POST(coachReq());
      expect(response.status).toBe(200);
      expect(mocks.releaseHold).toHaveBeenCalledWith("bk2", "checkout_expired");
      expect(mocks.enrollCheckoutRecovery).not.toHaveBeenCalled();
    });
  });
});
