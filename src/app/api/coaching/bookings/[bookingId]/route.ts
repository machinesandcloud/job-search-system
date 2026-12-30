import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin } from "@/lib/utils";
import { isDatabaseReady } from "@/lib/db";
import { resolveCoachingViewer } from "@/lib/coaching/service";
import { cancelBookingByMember, releaseHold, rescheduleBookingByMember } from "@/lib/coaching/bookings";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ bookingId: string }> }) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  if (!isDatabaseReady()) return NextResponse.json({ error: "Booking is not available right now." }, { status: 503 });
  const viewer = await resolveCoachingViewer();
  if (!viewer) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  const { bookingId } = await params;
  const payload = (await request.json().catch(() => ({}))) as { action?: unknown; startsAt?: unknown };

  if (payload.action === "release") {
    await releaseHold(bookingId, "member", viewer.userId);
    return NextResponse.json({ ok: true });
  }
  if (payload.action === "cancel") {
    const result = await cancelBookingByMember({ bookingId, userId: viewer.userId });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, refundRequested: Boolean(result.refundRequested) });
  }
  if (payload.action === "reschedule") {
    const startsAt = typeof payload.startsAt === "string" ? new Date(payload.startsAt) : null;
    if (!startsAt || Number.isNaN(startsAt.getTime())) return NextResponse.json({ error: "Pick a new time first." }, { status: 400 });
    const result = await rescheduleBookingByMember({ bookingId, userId: viewer.userId, startsAt });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
