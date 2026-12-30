import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin } from "@/lib/utils";
import { requireCoachAdminActor } from "@/lib/coach-admin-auth";
import { markReview } from "@/lib/coaching/service";
import { isReviewKind } from "@/lib/coaching/entitlements";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const { session } = await requireCoachAdminActor("support");
  const { messageId } = await params;
  const payload = (await request.json().catch(() => ({}))) as { action?: unknown; kind?: unknown };
  const action = payload.action === "declined" ? "declined" : payload.action === "used" ? "used" : null;
  if (!action) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  const kind = isReviewKind(payload.kind) ? payload.kind : null;
  const result = await markReview({ messageId, action, kind, coachEmail: session.email });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
