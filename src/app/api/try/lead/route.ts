import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { ensureSameOrigin, getClientIp } from "@/lib/utils";
import { attributionSourceKey } from "@/lib/attribution";
import { readAttributionFromRequest } from "@/lib/attribution-server";
import { verifyTryResultToken } from "@/lib/try-result-token";
import { captureTryLead, normalizeLeadEmail } from "@/lib/try-lead";

export const runtime = "nodejs";
export const maxDuration = 15;

/**
 * POST { email, resultToken, consent: true }
 * Emails the visitor the /try result they just got and starts lead nurture.
 * The result comes from a signed token minted by /api/try, never from client text.
 */
export async function POST(request: Request) {
  if (!ensureSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const email = normalizeLeadEmail(body?.email);
  if (!email) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (body?.consent !== true) {
    return NextResponse.json({ error: "Please confirm we can email you." }, { status: 400 });
  }

  const ip = getClientIp(request);
  const [ipLimit, emailLimit] = await Promise.all([
    rateLimit(`try-lead:ip:${ip}`, 5, 60 * 60 * 1000),
    rateLimit(`try-lead:email:${email}`, 3, 24 * 60 * 60 * 1000),
  ]);
  if (!ipLimit.ok || !emailLimit.ok) {
    return NextResponse.json({ error: "We've already sent a few of these. Check your inbox, or try again later." }, { status: 429 });
  }

  const verified = verifyTryResultToken(body?.resultToken);
  if (!verified) {
    return NextResponse.json({ error: "That result has expired. Run it again and we'll send the new one." }, { status: 400 });
  }

  const attribution = readAttributionFromRequest(request);
  try {
    const outcome = await captureTryLead({
      email,
      tool: verified.tool,
      result: verified.result,
      source: attributionSourceKey(attribution),
      attribution,
    });
    // Same response for suppressed addresses: never reveal whether an email opted out.
    if (outcome.reason === "send_failed" || outcome.reason === "no_db") {
      return NextResponse.json({ error: "We couldn't send that just now. Please try again in a minute." }, { status: 503 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[api/try/lead] failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "We couldn't send that just now. Please try again in a minute." }, { status: 503 });
  }
}
