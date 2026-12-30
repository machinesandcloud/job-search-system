import Stripe from "stripe";
import { NextResponse } from "next/server";
import { prisma, isDatabaseReady } from "@/lib/db";
import { getStripeClient } from "@/lib/stripe";
import {
  addBonusTokensToAccount,
  canAccessSubscriptionStatus,
  getBillingTokensPerCredit,
  isPaymentIssueSubscriptionStatus,
  logAppEvent,
  mapStripeStatusToAccountStatus,
  syncMvpUserToBillingIdentity,
} from "@/lib/billing";
import { mapStripePlanTier, syncStripeSubscriptionToAccount, syncUsersForAccountPlan } from "@/lib/subscription-sync";
import { onSubscriptionChanged, onUserChurned, onPaymentFailed, onPaymentRecovered, onTrialEnding } from "@/lib/zoho-engine";
import { processReferralConversion } from "@/lib/referral";
import { getMetaPurchaseValue, sendMetaEvent } from "@/lib/meta-capi";
import { cancelCheckoutRecovery, enrollCheckoutRecovery } from "@/lib/checkout-recovery";
import { confirmCoachBookingFromCheckout, releaseHold } from "@/lib/coaching/bookings";

export const runtime = "nodejs";

function getInvoiceSubscriptionId(invoice: Stripe.Invoice) {
  const fromParent = invoice.parent?.subscription_details?.subscription;
  if (typeof fromParent === "string") return fromParent;
  if (fromParent && typeof fromParent === "object" && "id" in fromParent) return fromParent.id;
  return null;
}

function getSiteUrl(path: string) {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || "https://zaricoach.com").replace(/\/$/, "");
  return `${base}${path}`;
}

/**
 * Meta CAPI Purchase for a completed subscription checkout. Never throws and is
 * capped at ~2s by sendMetaEvent, so it cannot break webhook processing.
 */
async function sendMetaPurchase(event: Stripe.Event, session: Stripe.Checkout.Session, accountId: string) {
  try {
    const metadata = session.metadata || {};
    await sendMetaEvent({
      eventName: "Purchase",
      eventId: metadata.meta_event_id || `purchase_${session.id}`,
      eventTime: event.created,
      eventSourceUrl: getSiteUrl("/billing/success"),
      user: {
        email: session.customer_details?.email || session.customer_email || null,
        externalId: accountId,
        fbp: metadata.meta_fbp || null,
        fbc: metadata.meta_fbc || null,
        ip: metadata.meta_client_ip || null,
        userAgent: metadata.meta_client_ua || null,
      },
      customData: {
        value: getMetaPurchaseValue({
          amountTotalCents: session.amount_total,
          planId: metadata.requestedPlanId,
          billing: metadata.billing,
        }),
        currency: (session.currency || "usd").toUpperCase(),
      },
    });
  } catch (error) {
    console.warn("[stripe-webhook] meta purchase skipped", error instanceof Error ? error.message : error);
  }
}

/** Renewals go to Meta as a custom SubscriptionRenewed event, never as Purchase. */
async function sendMetaRenewal(event: Stripe.Event, invoice: Stripe.Invoice, accountId: string) {
  try {
    if (invoice.billing_reason !== "subscription_cycle") return;
    const metadata = invoice.parent?.subscription_details?.metadata || {};
    await sendMetaEvent({
      eventName: "SubscriptionRenewed",
      eventId: `renewal_${invoice.id}`,
      eventTime: event.created,
      actionSource: "system_generated",
      user: {
        email: invoice.customer_email || null,
        externalId: accountId,
        fbp: metadata.meta_fbp || null,
        fbc: metadata.meta_fbc || null,
      },
      customData: {
        value: (invoice.amount_paid || 0) / 100,
        currency: (invoice.currency || "usd").toUpperCase(),
      },
    });
  } catch (error) {
    console.warn("[stripe-webhook] meta renewal skipped", error instanceof Error ? error.message : error);
  }
}

async function resolveAccountId(input: {
  metadataAccountId?: string | null;
  stripeSubscriptionId?: string | null;
  stripeCustomerId?: string | null;
  externalAuthId?: string | null;
  customerEmail?: string | null;
}) {
  if (input.metadataAccountId) return input.metadataAccountId;

  if (input.stripeSubscriptionId) {
    const bySubscription = await prisma.subscription.findUnique({
      where: { stripeSubscriptionId: input.stripeSubscriptionId },
    });
    if (bySubscription?.accountId) return bySubscription.accountId;
  }

  if (input.stripeCustomerId) {
    const byCustomer = await prisma.subscription.findUnique({
      where: { stripeCustomerId: input.stripeCustomerId },
    });
    if (byCustomer?.accountId) return byCustomer.accountId;
  }

  if (input.externalAuthId) {
    const identity = await syncMvpUserToBillingIdentity(input.externalAuthId);
    if (identity?.account?.id) return identity.account.id;
  }

  if (input.customerEmail) {
    const user = await prisma.user.findUnique({ where: { email: input.customerEmail.toLowerCase() } });
    if (user?.accountId) return user.accountId;
    if (user) {
      const account = await prisma.account.findFirst({ where: { ownerUserId: user.id } });
      if (account?.id) return account.id;
    }
  }

  return null;
}

async function upsertInvoiceStatus(input: {
  accountId: string;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  status: "active" | "past_due" | "unpaid" | "canceled";
  currentPeriodEnd?: Date | null;
  currentPeriodStart?: Date | null;
}) {
  const existing = await prisma.subscription.findUnique({ where: { accountId: input.accountId } });
  const record = await prisma.subscription.upsert({
    where: { accountId: input.accountId },
    update: {
      status: input.status,
      paymentIssue: isPaymentIssueSubscriptionStatus(input.status),
      stripeCustomerId: existing?.stripeCustomerId || input.stripeCustomerId || "",
      stripeSubscriptionId: existing?.stripeSubscriptionId || input.stripeSubscriptionId || "",
      currentPeriodEnd: input.currentPeriodEnd || existing?.currentPeriodEnd || null,
      currentPeriodStart: input.currentPeriodStart || existing?.currentPeriodStart || null,
    },
    create: {
      accountId: input.accountId,
      stripeCustomerId: input.stripeCustomerId || `pending_${input.accountId}`,
      stripeSubscriptionId: input.stripeSubscriptionId || `pending_${input.accountId}`,
      status: input.status,
      paymentIssue: isPaymentIssueSubscriptionStatus(input.status),
      currentPeriodEnd: input.currentPeriodEnd || null,
      currentPeriodStart: input.currentPeriodStart || null,
    },
  });

  await prisma.account.update({
    where: { id: input.accountId },
    data: {
      status: mapStripeStatusToAccountStatus(input.status),
      paymentIssue: isPaymentIssueSubscriptionStatus(input.status),
    },
  });

  await syncUsersForAccountPlan(input.accountId, mapStripePlanTier(record.planName, record.stripePriceId));
  return record;
}

export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signature || !secret) {
    return NextResponse.json({ error: "Missing webhook signature." }, { status: 400 });
  }

  if (!isDatabaseReady()) {
    return NextResponse.json({ error: "Billing database is not configured." }, { status: 503 });
  }

  let stripe;
  try {
    stripe = getStripeClient();
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Stripe is not configured." }, { status: 501 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, secret);
  } catch (error) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  const existing = await prisma.stripeEvent.findUnique({ where: { stripeEventId: event.id } });
  if (existing && ["processed", "skipped"].includes(existing.status)) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  const logRecord = existing
    ? await prisma.stripeEvent.update({
        where: { stripeEventId: event.id },
        data: { payload: event as any, status: "pending", errorMessage: null },
      })
    : await prisma.stripeEvent.create({
        data: {
          stripeEventId: event.id,
          eventType: event.type,
          payload: event as any,
          status: "pending",
        },
      });

  try {
    let accountId: string | null = null;

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;

        // One-time 1:1 coaching session payment
        if (session.mode === "payment" && session.metadata?.coachBooking === "true") {
          accountId = session.metadata?.accountId || session.client_reference_id || null;
          const result = await confirmCoachBookingFromCheckout(session);
          if (result.status === "not_found") throw new Error("Coaching booking not found for checkout session.");
          await logAppEvent("coach_booking_paid", {
            accountId,
            userId: session.metadata?.userId || null,
            metadataJson: { sessionId: session.id, bookingId: result.bookingId, result: result.status, amountTotal: session.amount_total ?? null },
          });
          break;
        }

        // One-time top-up payment
        if (session.mode === "payment" && session.metadata?.topup === "true") {
          accountId = await resolveAccountId({
            metadataAccountId: session.metadata?.accountId || session.client_reference_id,
            stripeCustomerId: typeof session.customer === "string" ? session.customer : session.customer?.id || null,
            customerEmail: session.customer_details?.email || session.customer_email || null,
          });

          if (!accountId) throw new Error("Unable to resolve account for top-up payment.");

          const credits = parseInt(session.metadata.credits || "0", 10);
          const tokensToAdd = credits * getBillingTokensPerCredit();
          await addBonusTokensToAccount(accountId, tokensToAdd);

          await logAppEvent("topup_completed", {
            accountId,
            metadataJson: {
              sessionId: session.id,
              packId: session.metadata.packId,
              credits,
              tokensToAdd,
            },
          });
          break;
        }

        if (session.mode !== "subscription") {
          await prisma.stripeEvent.update({
            where: { stripeEventId: event.id },
            data: { status: "skipped", processedAt: new Date() },
          });
          return NextResponse.json({ received: true, skipped: true });
        }

        accountId = await resolveAccountId({
          metadataAccountId: session.metadata?.accountId || session.client_reference_id,
          stripeCustomerId: typeof session.customer === "string" ? session.customer : session.customer?.id || null,
          stripeSubscriptionId: typeof session.subscription === "string" ? session.subscription : null,
          externalAuthId: session.metadata?.externalAuthId || null,
          customerEmail: session.customer_details?.email || session.customer_email || null,
        });

        if (!accountId) throw new Error("Unable to resolve account for checkout.session.completed.");

        if (typeof session.subscription === "string") {
          const subscription = await stripe.subscriptions.retrieve(session.subscription);
        await syncStripeSubscriptionToAccount(accountId, subscription);
        }

        // Fire-and-forget: reward referrer if this subscriber was referred
        const checkoutEmail = session.customer_details?.email || session.customer_email;
        if (checkoutEmail) {
          void processReferralConversion(checkoutEmail.toLowerCase());
        }

        await logAppEvent("checkout_completed", {
          accountId,
          userId: session.metadata?.userId || null,
          metadataJson: {
            sessionId: session.id,
            customerId: typeof session.customer === "string" ? session.customer : session.customer?.id || null,
            subscriptionId: typeof session.subscription === "string" ? session.subscription : null,
            source: session.metadata?.attr_source || null,
            amountTotal: session.amount_total ?? null,
          },
        });

        // They paid: stop any abandoned-checkout emails (account owner + checkout email).
        {
          const owner = await prisma.user.findFirst({ where: { accountId }, select: { email: true } });
          await cancelCheckoutRecovery(owner?.email, checkoutEmail);
        }

        await sendMetaPurchase(event, session, accountId);
        break;
      }

      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.metadata?.coachBooking === "true" && session.metadata.bookingId) {
          accountId = session.metadata.accountId || null;
          await releaseHold(session.metadata.bookingId, "checkout_expired");
          break;
        }
        if (session.mode !== "subscription") {
          await prisma.stripeEvent.update({
            where: { stripeEventId: event.id },
            data: { status: "skipped", processedAt: new Date() },
          });
          return NextResponse.json({ received: true, skipped: true });
        }

        // Only signed-up users with a resolvable account; anonymous sessions are ignored.
        const metaUserId = session.metadata?.userId || null;
        const user = metaUserId
          ? await prisma.user.findUnique({
              where: { id: metaUserId },
              select: { id: true, email: true, firstName: true, accountId: true, account: { select: { subscription: { select: { status: true } } } } },
            })
          : null;
        accountId = session.metadata?.accountId || session.client_reference_id || user?.accountId || null;

        let recovery: string = "no_user";
        if (user && accountId) {
          const decision = await enrollCheckoutRecovery({
            email: user.email,
            firstName: user.firstName,
            subscriptionStatus: user.account?.subscription?.status ?? null,
            planId: session.metadata?.requestedPlanId || null,
            billing: session.metadata?.billing || null,
            sessionId: session.id,
            // Session expiry is ~24h after start; "abandoned" counts from when it was opened.
            abandonedAt: new Date((session.created || event.created) * 1000),
            trigger: "stripe_expired",
          });
          recovery = decision.action === "enroll" ? "enrolled" : decision.reason;
        }

        await logAppEvent("checkout_expired", {
          accountId,
          userId: user?.id || null,
          metadataJson: { sessionId: session.id, requestedPlanId: session.metadata?.requestedPlanId || null, recovery },
        });
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        accountId = await resolveAccountId({
          metadataAccountId: subscription.metadata?.accountId || null,
          stripeSubscriptionId: subscription.id,
          stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || null,
          externalAuthId: subscription.metadata?.externalAuthId || null,
        });

        if (!accountId) throw new Error(`Unable to resolve account for ${event.type}.`);

        const finalStatus = event.type === "customer.subscription.deleted" ? "canceled" : undefined;
        await syncStripeSubscriptionToAccount(accountId, subscription, {
          status: finalStatus,
          paymentIssue: finalStatus ? isPaymentIssueSubscriptionStatus(finalStatus) : undefined,
        });

        // Zoho CRM sync (fire-and-forget)
        const owner = await prisma.user.findFirst({ where: { accountId } });
        if (owner) {
          const price = subscription.items.data[0]?.price;
          const planName = (price?.nickname ?? subscription.metadata?.planName ?? "Unknown Plan") as string;
          const planTier = mapStripePlanTier(planName, price?.id ?? null);
          const subscriptionStatus = finalStatus ?? subscription.status;

          if (subscriptionStatus === "canceled") {
            void onUserChurned({
              email: owner.email,
              firstName: owner.firstName ?? undefined,
              planTier,
              reason: "Subscription canceled",
              mrr: (price?.unit_amount ?? 0) / 100,
            });
          } else {
            void onSubscriptionChanged({
              userId: owner.id,
              accountId,
              email: owner.email,
              firstName: owner.firstName ?? "",
              lastName: owner.lastName ?? "",
              planName,
              planTier,
              subscriptionStatus,
              stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id,
              stripeSubscriptionId: subscription.id,
              trialEnd: subscription.trial_end ? new Date(subscription.trial_end * 1000) : null,
              currentPeriodEnd: (subscription as unknown as { current_period_end?: number }).current_period_end ? new Date((subscription as unknown as { current_period_end: number }).current_period_end * 1000) : null,
              amount: (price?.unit_amount ?? 0) / 100,
            });
          }
        }

        const eventName =
          event.type === "customer.subscription.created"
            ? "subscription_created"
            : event.type === "customer.subscription.deleted"
              ? "subscription_canceled"
              : "subscription_updated";

        await logAppEvent(eventName, {
          accountId,
          metadataJson: {
            stripeSubscriptionId: subscription.id,
            status: finalStatus || subscription.status,
            cancelAtPeriodEnd: subscription.cancel_at_period_end,
          },
        });
        break;
      }

      case "customer.subscription.trial_will_end": {
        // Fires 3 days before trial ends — more reliable than our cron scan
        const subscription = event.data.object as Stripe.Subscription;
        accountId = await resolveAccountId({
          stripeSubscriptionId: subscription.id,
          stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || null,
        });
        if (accountId) {
          const owner = await prisma.user.findFirst({ where: { accountId } });
          if (owner) {
            const sessionCount = await prisma.coachingSession.count({ where: { userId: owner.id, status: "complete" } });
            void onTrialEnding({
              userId: owner.id,
              email: owner.email,
              firstName: owner.firstName ?? "",
              planTier: owner.planTier ?? "free",
              daysRemaining: 3,
              sessionCount,
            });
          }
          await logAppEvent("trial_will_end", { accountId, metadataJson: { stripeSubscriptionId: subscription.id } });
        }
        break;
      }

      case "invoice.payment_succeeded":
      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const stripeSubscriptionId = getInvoiceSubscriptionId(invoice);
        const stripeCustomerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id || null;

        accountId = await resolveAccountId({
          stripeSubscriptionId,
          stripeCustomerId,
        });

        if (!accountId) throw new Error(`Unable to resolve account for ${event.type}.`);

        const isFailure = event.type === "invoice.payment_failed";

        if (stripeSubscriptionId) {
          const subscription = await stripe.subscriptions.retrieve(stripeSubscriptionId);
          await syncStripeSubscriptionToAccount(accountId, subscription, {
            status: isFailure ? "past_due" : "active",
            paymentIssue: isPaymentIssueSubscriptionStatus(isFailure ? "past_due" : "active"),
          });
        } else {
          const linePeriod = invoice.lines.data[0]?.period;
          await upsertInvoiceStatus({
            accountId,
            stripeCustomerId,
            stripeSubscriptionId,
            status: isFailure ? "past_due" : "active",
            currentPeriodStart: linePeriod?.start ? new Date(linePeriod.start * 1000) : null,
            currentPeriodEnd: linePeriod?.end ? new Date(linePeriod.end * 1000) : null,
          });
        }

        // Engine hooks for dunning and Books sync
        const owner = await prisma.user.findFirst({ where: { accountId } });
        if (owner) {
          const price = stripeSubscriptionId
            ? (await stripe.subscriptions.retrieve(stripeSubscriptionId)).items.data[0]?.price
            : null;
          const planName = price?.nickname ?? "Zari Subscription";
          const planTier = owner.planTier ?? "free";

          if (isFailure) {
            void onPaymentFailed({
              email: owner.email,
              firstName: owner.firstName ?? undefined,
              planTier,
              invoiceId: invoice.id,
              amountCents: invoice.amount_due,
            });
          } else {
            // Renewal payment success — sync to Books, cancel any active dunning
            void onPaymentRecovered({
              email: owner.email,
              firstName: owner.firstName ?? undefined,
              planTier,
              planName,
              amountCents: invoice.amount_paid,
              stripeInvoiceId: invoice.id,
              stripeSubscriptionId: stripeSubscriptionId ?? undefined,
              periodEnd: invoice.lines.data[0]?.period?.end
                ? new Date(invoice.lines.data[0].period.end * 1000)
                : null,
            });
          }
        }

        await logAppEvent(
          isFailure ? "subscription_payment_failed" : "subscription_payment_succeeded",
          {
            accountId,
            metadataJson: {
              invoiceId: invoice.id,
              stripeSubscriptionId,
              amountDue: invoice.amount_due,
              amountPaid: invoice.amount_paid,
              billingReason: invoice.billing_reason ?? null,
              source: invoice.parent?.subscription_details?.metadata?.attr_source ?? null,
            },
          }
        );

        if (!isFailure) await sendMetaRenewal(event, invoice, accountId);
        break;
      }

      default: {
        await prisma.stripeEvent.update({
          where: { stripeEventId: event.id },
          data: { status: "skipped", processedAt: new Date() },
        });
        return NextResponse.json({ received: true, skipped: true });
      }
    }

    await prisma.stripeEvent.update({
      where: { stripeEventId: logRecord.stripeEventId },
      data: {
        accountId,
        status: "processed",
        processedAt: new Date(),
        errorMessage: null,
      },
    });

    return NextResponse.json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown webhook processing error.";
    console.error("[stripe-webhook]", message, error);
    await prisma.stripeEvent.update({
      where: { stripeEventId: logRecord.stripeEventId },
      data: {
        status: "failed",
        errorMessage: message.slice(0, 500),
      },
    });
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
