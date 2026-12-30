import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin } from "@/lib/utils";
import { requireCoachAdminActor } from "@/lib/coach-admin-auth";
import { logAppEvent } from "@/lib/billing";
import { postCoachReply } from "@/lib/coaching/service";
import { sendCoachReplyNotification } from "@/lib/coaching/notify";
import { MAX_MESSAGE_CHARS } from "@/lib/coaching/entitlements";

export const runtime = "nodejs";

/** Coach reply. The text is written (or edited and approved) by the coach; it is sent exactly as submitted. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const { session, user } = await requireCoachAdminActor("support");
  const { threadId } = await params;
  const payload = (await request.json().catch(() => ({}))) as { body?: unknown };
  const body = typeof payload.body === "string" ? payload.body.trim() : "";
  if (!body) return NextResponse.json({ error: "Write a reply first." }, { status: 400 });
  if (body.length > MAX_MESSAGE_CHARS * 2) return NextResponse.json({ error: "Reply is too long." }, { status: 400 });

  const result = await postCoachReply({ threadId, coachUserId: user.id, coachEmail: session.email, body });
  if (!result) return NextResponse.json({ error: "Thread not found." }, { status: 404 });

  await logAppEvent("coach_reply_sent", { userId: result.user.id, metadataJson: { threadId, coach: session.email } });
  await sendCoachReplyNotification({ to: result.user.email, firstName: result.user.firstName, replyText: body });
  return NextResponse.json({ ok: true, messageId: result.message.id });
}
