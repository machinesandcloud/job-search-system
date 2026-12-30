"use client";

import { useEffect, useRef, useState } from "react";
import { getPricingPlanById, type PricingPlanId } from "@/lib/pricing-catalog";
import { startSubscriptionCheckout } from "@/lib/checkout-client";
import { track } from "@/lib/track-client";

export type UpgradeNotice = {
  requiredPlanId: string;
  title: string;
  body: string;
  /** Human label for what they just tried, e.g. "Mock Interview". */
  attempted?: string | null;
};

function resolvePlanId(id?: string | null): PricingPlanId {
  return id === "growth" || id === "executive" ? id : "search";
}

/**
 * The paywall moment: what they just tried, what the plan unlocks, the monthly
 * price, and one button. Free users go straight to Stripe checkout for the right
 * plan; paying users (who need a higher plan) go to plan management, since
 * checkout only creates new subscriptions.
 */
export function UpgradePaywallModal({
  notice,
  isPaid,
  onClose,
}: {
  notice: UpgradeNotice;
  isPaid: boolean;
  onClose: () => void;
}) {
  const plan = getPricingPlanById(resolvePlanId(notice.requiredPlanId))!;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const accent = plan.id === "executive" ? "#D97706" : "#2563EB";

  useEffect(() => {
    track("paywall_view", { k: plan.id, attempted: notice.attempted?.slice(0, 60) || undefined, paid: isPaid });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    buttonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function upgrade() {
    if (isPaid) {
      window.location.assign(`/settings/subscription?upgrade=${plan.id}`);
      return;
    }
    setLoading(true);
    setError(null);
    const message = await startSubscriptionCheckout(plan.id, "monthly", "paywall");
    if (message) {
      setError(message);
      setLoading(false);
    }
  }

  const attempted = notice.attempted?.trim();

  return (
    <div className="zari-paywall" role="dialog" aria-modal="true" aria-labelledby="zari-paywall-title"
      data-track-section="paywall-modal" data-track-form="paywall"
      style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ position: "absolute", inset: 0, background: "rgba(8,12,24,0.62)", backdropFilter: "blur(4px)" }} onClick={onClose} />
      <div className="zari-paywall-card" style={{
        position: "relative", background: "var(--z-card, #fff)", borderRadius: 22, maxWidth: 440, width: "100%",
        maxHeight: "calc(100dvh - 32px)", overflowY: "auto",
        boxShadow: "0 32px 80px rgba(0,0,0,0.35)", border: "1px solid var(--z-bd, #E4E6EA)",
      }}>
        <div style={{ height: 4, background: `linear-gradient(90deg, ${accent}, #60A5FA)` }} />
        <button type="button" onClick={onClose} aria-label="Close" data-track="paywall-close"
          style={{ position: "absolute", top: 14, right: 14, width: 32, height: 32, borderRadius: 9, border: "1px solid var(--z-bd, #E4E6EA)", background: "var(--z-raise, #F7F8FA)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--z-text2, #52535A)" }}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 11, height: 11 }}><path d="M3 3l10 10M13 3L3 13" strokeLinecap="round" /></svg>
        </button>

        <div style={{ padding: "26px 22px 22px" }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: accent, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: 8 }}>
            {isPaid ? `Included in ${plan.name}` : `Unlock with ${plan.name}`}
          </div>
          <h3 id="zari-paywall-title" style={{ fontSize: 21, fontWeight: 900, color: "var(--z-text, #111827)", margin: "0 40px 8px 0", letterSpacing: "-0.03em", lineHeight: 1.2 }}>
            {attempted ? `Keep going with ${attempted}` : notice.title}
          </h3>
          <p style={{ fontSize: 14, color: "var(--z-text2, #52535A)", lineHeight: 1.6, margin: "0 0 16px" }}>
            {notice.body}
          </p>

          <div style={{ background: "var(--z-raise, #F7F8FA)", borderRadius: 14, padding: "14px 16px", marginBottom: 16, border: "1px solid var(--z-bd, #E4E6EA)" }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: "var(--z-text, #111827)" }}>{plan.name}</span>
              <span>
                <span style={{ fontSize: 26, fontWeight: 900, color: "var(--z-text, #111827)", letterSpacing: "-0.04em" }}>{plan.price}</span>
                <span style={{ fontSize: 13, color: "var(--z-text3, #818285)", fontWeight: 600 }}>{plan.period}</span>
              </span>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--z-text3, #818285)", marginTop: 2 }}>Billed monthly · {plan.tokenLine}</div>
            <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0", display: "grid", gap: 8 }}>
              {plan.features.filter((f) => !/\bonly$/i.test(f)).slice(0, 5).map((feature) => (
                <li key={feature} style={{ display: "flex", alignItems: "flex-start", gap: 9, fontSize: 13.5, color: "var(--z-text, #111827)", lineHeight: 1.4 }}>
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden style={{ width: 16, height: 16, flexShrink: 0, marginTop: 1 }}>
                    <circle cx="8" cy="8" r="7" fill={accent} fillOpacity="0.14" />
                    <path d="M5 8l2 2 4-4" stroke={accent} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {feature}
                </li>
              ))}
            </ul>
          </div>

          <button ref={buttonRef} type="button" onClick={upgrade} disabled={loading} data-track={isPaid ? "paywall-switch-plan" : "paywall-upgrade"}
            style={{ width: "100%", minHeight: 50, fontSize: 15, fontWeight: 800, borderRadius: 13, border: "none", background: accent, color: "#fff", cursor: loading ? "default" : "pointer", boxShadow: `0 8px 24px ${accent}40`, opacity: loading ? 0.75 : 1 }}>
            {loading ? "Opening secure checkout…" : isPaid ? `Switch to ${plan.name} →` : `Get ${plan.name} for ${plan.price}/mo →`}
          </button>
          {error && <p role="alert" style={{ margin: "10px 0 0", fontSize: 13, color: "#B45309", textAlign: "center" }}>{error}</p>}
          <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "var(--z-text3, #818285)", textAlign: "center", lineHeight: 1.5 }}>
            Monthly means monthly. Cancel anytime from Billing.
          </p>
          <div style={{ marginTop: 6, textAlign: "center" }}>
            <button type="button" onClick={onClose} data-track="paywall-not-now" style={{ fontSize: 13, color: "var(--z-text3, #818285)", background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: "8px 12px" }}>
              Not now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
