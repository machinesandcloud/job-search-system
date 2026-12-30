import { NextResponse } from "next/server";
import { setCurrentUserSessionOnResponse } from "@/lib/mvp/auth";
import { createPlatformUser } from "@/lib/platform-users";
import { rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { onUserSignedUp } from "@/lib/zoho-engine";
import { sendNewUserNotification } from "@/lib/email";
import { recordReferralSignup } from "@/lib/referral";
import { enroll, sendNow } from "@/lib/email-sequences";
import { getMetaRequestContext, sendMetaEvent } from "@/lib/meta-capi";
import { readAttributionFromRequest, saveUserAttribution } from "@/lib/attribution-server";
import { linkVisitorToUser } from "@/lib/visitor-link";

export const maxDuration = 15;

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rl = await rateLimit(`signup:${ip}`, 5, 60 * 60 * 1000); // 5 signups per hour per IP
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many sign-up attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rl.retryAt - Date.now()) / 1000)) } }
    );
  }

  const body = await request.json().catch(() => ({}));
  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const refCode = String(body.ref || "").trim().slice(0, 32);

  if (!firstName || !lastName || !email || !password) {
    return NextResponse.json({ error: "All fields are required." }, { status: 400 });
  }

  if (password.length < 8) {
    return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
  }
  if (password.length > 1024) {
    return NextResponse.json({ error: "Password is too long." }, { status: 400 });
  }

  try {
    const user = await createPlatformUser({ firstName, lastName, email, password });
    // First + last touch from the zari_attr cookie (non-fatal, first write wins).
    await saveUserAttribution(user.userId, readAttributionFromRequest(request), "email");
    await linkVisitorToUser(request, user.userId);

    // Fire-and-forget: non-critical background work (safe to lose on serverless)
    sendNewUserNotification({ firstName, lastName, email, userId: user.userId, method: "email" }).catch(() => {});
    if (refCode) recordReferralSignup(refCode, email).catch(() => {});
    onUserSignedUp({
      userId: user.userId,
      accountId: (user.profile as any)?.accountId ?? user.userId,
      email,
      firstName,
      lastName,
      source: "Direct",
    }).catch((err) => console.error("[signup] onUserSignedUp failed for", email, err));

    // Await welcome email before returning — must survive serverless response flush
    try {
      await enroll("trial_onboarding", email, { firstName, lastName });
      await sendNow("trial_onboarding", email);
    } catch (err) {
      console.error("[signup] welcome email failed for", email, err);
    }

    // Meta CompleteRegistration (no-op unless CAPI env is set). The browser fires the
    // pixel event with the same id so Meta deduplicates the pair.
    const metaEventId = `signup_${user.userId}`;
    const metaContext = getMetaRequestContext(request);
    await sendMetaEvent({
      eventName: "CompleteRegistration",
      eventId: metaEventId,
      eventSourceUrl: request.headers.get("referer") || new URL("/signup", request.url).toString(),
      user: { email, externalId: user.userId, ...metaContext },
    });

    const response = NextResponse.json({ ok: true, user: user.profile, metaEventId }, { status: 201 });
    return setCurrentUserSessionOnResponse(response, user.userId);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to create account." }, { status: 409 });
  }
}
