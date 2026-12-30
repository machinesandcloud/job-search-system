"use client";

import { trackMeta } from "@/lib/meta-pixel-client";
import { flush, track } from "@/lib/track-client";

/**
 * Starts a Stripe subscription checkout for the signed-in user and redirects.
 * Shared by the pricing cards and the in-app paywall modal. Returns an error
 * message instead of throwing; on success the browser navigates away.
 */
export async function startSubscriptionCheckout(
  planId?: string,
  billing: "monthly" | "annual" = "monthly",
  origin: string = "pricing",
): Promise<string | null> {
  track("checkout_click", { k: planId || "default", from: origin, billing });
  try {
    const res = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(planId ? { planId, billing } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      track("checkout_error", { k: res.status === 401 ? "signed_out" : res.status === 409 ? "already_subscribed" : res.status >= 500 ? "server" : "rejected", plan: planId || "default", status: res.status });
      return data.error || "Unable to start checkout.";
    }
    if (typeof data.metaEventId === "string") {
      trackMeta(
        "InitiateCheckout",
        { content_name: planId || "default", currency: "USD" },
        data.metaEventId.replace(/^purchase_/, "checkout_"),
      );
    }
    flush(true); // the page is about to unload
    window.location.href = data.url;
    return null;
  } catch {
    track("checkout_error", { k: "network", plan: planId || "default" });
    return "Unable to start checkout.";
  }
}
