import { NextRequest, NextResponse } from "next/server";
import { syncCurrentUserToBillingIdentity } from "@/lib/billing";
import { getMetaPurchaseValue } from "@/lib/meta-capi";
import { getStripeClient } from "@/lib/stripe";

export const runtime = "nodejs";

/**
 * Returns the Meta Purchase event id/value for a completed checkout session so the
 * success page can fire the pixel Purchase that deduplicates with the webhook's CAPI
 * event. Signed-in owner of the session only; inert when the pixel isn't configured.
 */
export async function GET(request: NextRequest) {
  if (!process.env.NEXT_PUBLIC_META_PIXEL_ID) {
    return NextResponse.json({ enabled: false });
  }

  const sessionId = `${request.nextUrl.searchParams.get("session_id") || ""}`.trim();
  if (!/^cs_[A-Za-z0-9_]{8,200}$/.test(sessionId)) {
    return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  }

  const identity = await syncCurrentUserToBillingIdentity().catch(() => null);
  if (!identity) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  try {
    const stripe = getStripeClient();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const metadata = session.metadata || {};
    const belongsToUser =
      metadata.userId === identity.user.id ||
      metadata.accountId === identity.account.id ||
      session.client_reference_id === identity.account.id;
    if (!belongsToUser) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    if (session.mode !== "subscription" || session.status !== "complete") {
      return NextResponse.json({ enabled: true, ready: false });
    }

    return NextResponse.json({
      enabled: true,
      ready: true,
      eventId: metadata.meta_event_id || `purchase_${session.id}`,
      value: getMetaPurchaseValue({
        amountTotalCents: session.amount_total,
        planId: metadata.requestedPlanId,
        billing: metadata.billing,
      }),
      currency: (session.currency || "usd").toUpperCase(),
    });
  } catch {
    return NextResponse.json({ enabled: true, ready: false });
  }
}
