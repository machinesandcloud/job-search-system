import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin } from "@/lib/utils";
import { requireCoachAdminActor } from "@/lib/coach-admin-auth";
import { logAppEvent } from "@/lib/billing";
import { applyCoachBookingAction, type CoachBookingAction } from "@/lib/coaching/bookings";

export const runtime = "nodejs";

function parseAction(payload: Record<string, unknown>): CoachBookingAction | null {
  const note = typeof payload.note === "string" ? payload.note : undefined;
  switch (payload.action) {
    case "meeting_link":
      return { action: "meeting_link", meetingUrl: typeof payload.meetingUrl === "string" ? payload.meetingUrl : "" };
    case "complete":
      return { action: "complete" };
    case "no_show":
      return { action: "no_show" };
    case "cancel":
      return { action: "cancel", note };
    case "refund_issued":
      return { action: "refund_issued", note };
    case "refund_not_eligible":
      return { action: "refund_not_eligible", note };
    case "coach_note":
      return { action: "coach_note", note: note || "" };
    default:
      return null;
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ bookingId: string }> }) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const { session } = await requireCoachAdminActor("support");
  const { bookingId } = await params;
  const payload = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = parseAction(payload);
  if (!action) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  const result = await applyCoachBookingAction(bookingId, action, session.email);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  await logAppEvent("coach_booking_admin_action", { metadataJson: { bookingId, action: action.action, coach: session.email } });
  return NextResponse.json({ ok: true, refundRequested: Boolean(result.refundRequested) });
}
