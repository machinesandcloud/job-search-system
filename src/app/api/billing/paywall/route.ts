import { NextResponse } from "next/server";
import { getCurrentSubscriptionAccess } from "@/lib/billing";
import { recordPaywallHit } from "@/lib/paywall";
import { rateLimit } from "@/lib/rate-limit";
import { ensureSameOrigin } from "@/lib/utils";

export const runtime = "nodejs";

/** Records a paywall shown by a client-side gate (downloads, rewrites) for the funnel. */
export async function POST(request: Request) {
  if (!ensureSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }
  const access = await getCurrentSubscriptionAccess().catch(() => null);
  if (!access?.ok || !access.user) return NextResponse.json({ ok: false }, { status: 401 });
  if (access.user.role === "admin" || access.user.role === "support") return NextResponse.json({ ok: true });

  const rl = await rateLimit(`paywall:${access.user.id}`, 30, 60 * 60 * 1000);
  if (!rl.ok) return NextResponse.json({ ok: true, throttled: true });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const requiredPlanId = typeof body.requiredPlanId === "string" && ["search", "growth", "executive"].includes(body.requiredPlanId) ? body.requiredPlanId : "search";
  const featureName = typeof body.featureName === "string" ? body.featureName.replace(/[^a-z0-9_-]/gi, "").slice(0, 60) : "client_gate";
  const isPaid = Boolean(access.subscription && ["active", "trialing"].includes(access.subscription.status));

  await recordPaywallHit({
    accountId: access.account?.id,
    userId: access.user.id,
    email: access.user.email,
    firstName: access.user.firstName,
    featureName: featureName || "client_gate",
    reason: isPaid ? "plan_too_low" : "feature_locked",
    tier: isPaid ? "paid" : "free",
    requiredPlanId,
    extra: { gate: "client", message: typeof body.message === "string" ? body.message.slice(0, 200) : null },
  });
  return NextResponse.json({ ok: true });
}
