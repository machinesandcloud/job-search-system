import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin, getBaseUrl } from "@/lib/utils";
import { isDatabaseReady, prisma } from "@/lib/db";
import { getStripeClient } from "@/lib/stripe";
import { rateLimit } from "@/lib/rate-limit";
import { resolveCoachingViewer } from "@/lib/coaching/service";
import { createIncludedBooking, createPaidBookingCheckout } from "@/lib/coaching/bookings";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  if (!isDatabaseReady()) return NextResponse.json({ error: "Booking is not available right now." }, { status: 503 });

  const viewer = await resolveCoachingViewer();
  if (!viewer) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  const payload = (await request.json().catch(() => ({}))) as { startsAt?: unknown; mode?: unknown; note?: unknown; timeZone?: unknown };
  const startsAt = typeof payload.startsAt === "string" ? new Date(payload.startsAt) : null;
  if (!startsAt || Number.isNaN(startsAt.getTime())) return NextResponse.json({ error: "Pick a time first." }, { status: 400 });
  const mode = payload.mode === "included" ? "included" : "paid";
  const note = typeof payload.note === "string" ? payload.note : null;
  const timeZone = typeof payload.timeZone === "string" ? payload.timeZone : null;

  const limit = await rateLimit(`coach-book:${viewer.userId}`, 12, 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ error: "Too many booking attempts. Try again in a bit." }, { status: 429 });

  if (mode === "included") {
    const result = await createIncludedBooking({ viewer, startsAt, note, timeZone });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, bookingId: result.bookingId, confirmed: true });
  }

  let stripe;
  try {
    stripe = getStripeClient();
  } catch {
    return NextResponse.json({ error: "Payments are not configured." }, { status: 501 });
  }
  const subscription = await prisma.subscription.findUnique({ where: { accountId: viewer.accountId }, select: { stripeCustomerId: true } }).catch(() => null);
  const customerId = subscription?.stripeCustomerId?.startsWith("cus_") ? subscription.stripeCustomerId : null;

  const result = await createPaidBookingCheckout({
    viewer,
    startsAt,
    note,
    timeZone,
    origin: request.nextUrl.origin || getBaseUrl(),
    stripe,
    customerId,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, bookingId: result.bookingId, url: result.checkoutUrl });
}
