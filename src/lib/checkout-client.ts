"use client";

import { trackMeta } from "@/lib/meta-pixel-client";

/**
 * Starts a Stripe subscription checkout for the signed-in user and redirects.
 * Shared by the pricing cards and the in-app paywall modal. Returns an error
 * message instead of throwing; on success the browser navigates away.
 */
export async function startSubscriptionCheckout(planId?: string, billing: "monthly" | "annual" = "monthly"): Promise<string | null> {
  try {
    const res = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(planId ? { planId, billing } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      return data.error || "Unable to start checkout.";
    }
    if (typeof data.metaEventId === "string") {
      trackMeta(
        "InitiateCheckout",
        { content_name: planId || "default", currency: "USD" },
        data.metaEventId.replace(/^purchase_/, "checkout_"),
      );
    }
    window.location.href = data.url;
    return null;
  } catch {
    return "Unable to start checkout.";
  }
}
