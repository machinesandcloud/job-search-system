"use client";

import type { CSSProperties } from "react";
import { useState } from "react";
import { startSubscriptionCheckout } from "@/lib/checkout-client";

export function SubscriptionCheckoutButton({
  label,
  className,
  planId,
  buttonStyle,
}: {
  label: string;
  className: string;
  planId?: string;
  buttonStyle?: CSSProperties;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setError(null);
    const message = await startSubscriptionCheckout(planId);
    if (message) setError(message);
    setLoading(false);
  }

  return (
    <div className="mt-8">
      <button type="button" onClick={handleClick} disabled={loading} className={className} style={buttonStyle} data-track={`checkout-${planId || "default"}`}>
        {loading ? "Redirecting..." : `${label} →`}
      </button>
      {error ? <p className="mt-3 text-center text-xs text-amber-300">{error}</p> : null}
    </div>
  );
}
