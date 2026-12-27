import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getMetaRequestContext, isMetaCapiConfigured } from "@/lib/meta-capi";
import { attributionToStripeMetadata } from "@/lib/attribution";
import { getUserAttribution, readAttributionFromRequest } from "@/lib/attribution-server";
import { getStripeClient, getStripeSubscriptionPriceId } from "@/lib/stripe";
import { ensureSameOrigin } from "@/lib/utils";
import {
  getBillingCancelUrl,
  getBillingSuccessUrl,
  logAppEvent,
  syncCurrentUserToBillingIdentity,
} from "@/lib/billing";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!ensureSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { planId?: string; billing?: string };
  const requestedPlanId = typeof body.planId === "string" ? body.planId.trim().toLowerCase() : null;
  const requestedBilling: "monthly" | "annual" = body.billing === "annual" ? "annual" : "monthly";

  const identity = await syncCurrentUserToBillingIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const existingSubscription = identity.subscription;
  if (existingSubscription && ["active", "trialing"].includes(existingSubscription.status)) {
    return NextResponse.json({ error: "An active subscription already exists for this account." }, { status: 409 });
  }

  const priceId = getStripeSubscriptionPriceId(requestedPlanId, requestedBilling);
  if (!priceId) {
    return NextResponse.json(
      { error: requestedPlanId ? `Stripe price for plan "${requestedPlanId}" is not configured.` : "Monthly Stripe price is not configured." },
      { status: 501 }
    );
  }

  let stripe;
  try {
    stripe = getStripeClient();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Stripe is not configured.";
    return NextResponse.json({ error: message }, { status: 501 });
  }

  // Meta attribution: the purchase event id is generated up front (session.id isn't known
  // before create), stored in metadata for the webhook's CAPI Purchase, and returned to
  // the browser so the success page fires the pixel Purchase with the same id.
  // Nothing is added unless Meta tracking is configured.
  const metaEnabled = isMetaCapiConfigured() || Boolean(process.env.NEXT_PUBLIC_META_PIXEL_ID);
  const metaEventId = metaEnabled ? `purchase_${randomUUID()}` : null;
  const metaMetadata: Record<string, string> = {};
  if (metaEventId) {
    const metaContext = getMetaRequestContext(request);
    metaMetadata.meta_event_id = metaEventId;
    if (metaContext.fbp) metaMetadata.meta_fbp = metaContext.fbp.slice(0, 500);
    if (metaContext.fbc) metaMetadata.meta_fbc = metaContext.fbc.slice(0, 500);
    if (metaContext.ip) metaMetadata.meta_client_ip = metaContext.ip.slice(0, 100);
    if (metaContext.userAgent) metaMetadata.meta_client_ua = metaContext.userAgent.slice(0, 500);
  }

  // Attribution: what we stored at signup, else the visitor's cookie, so revenue in
  // Stripe (and our webhook) can be traced to the source that brought the user.
  const storedAttribution = await getUserAttribution(identity.user.id);
  const attributionMetadata = storedAttribution
    ? attributionToStripeMetadata(storedAttribution.attribution, storedAttribution.source)
    : attributionToStripeMetadata(readAttributionFromRequest(request));

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${getBillingSuccessUrl(request.nextUrl.origin)}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: getBillingCancelUrl(request.nextUrl.origin),
    allow_promotion_codes: true,
    client_reference_id: identity.account.id,
    metadata: {
      accountId: identity.account.id,
      userId: identity.user.id,
      externalAuthId: identity.mvpUser?.id || identity.user.id,
      requestedPlanId: requestedPlanId || "default",
      billing: requestedBilling,
      ...metaMetadata,
      ...attributionMetadata,
    },
    ...(existingSubscription?.stripeCustomerId
      ? { customer: existingSubscription.stripeCustomerId }
      : { customer_email: identity.user.email }),
    subscription_data: {
      metadata: {
        accountId: identity.account.id,
        userId: identity.user.id,
        externalAuthId: identity.mvpUser?.id || identity.user.id,
        requestedPlanId: requestedPlanId || "default",
        billing: requestedBilling,
        ...metaMetadata,
        ...attributionMetadata,
      },
    },
  });

  await logAppEvent("checkout_started", {
    accountId: identity.account.id,
    userId: identity.user.id,
    metadataJson: {
      sessionId: session.id,
      priceId,
      requestedPlanId,
      billing: requestedBilling,
      mode: "subscription",
      source: attributionMetadata.attr_source ?? "direct",
    },
  });

  return NextResponse.json({ url: session.url, sessionId: session.id, metaEventId });
}
