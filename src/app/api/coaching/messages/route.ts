import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin } from "@/lib/utils";
import { isDatabaseReady } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { logAppEvent, getReadablePlanName } from "@/lib/billing";
import { postMemberMessage, resolveCoachingViewer } from "@/lib/coaching/service";
import { sendNewMemberMessageNotification } from "@/lib/coaching/notify";
import {
  MAX_MEMBER_MESSAGES_PER_DAY,
  MAX_MESSAGE_CHARS,
  REVIEW_KIND_LABEL,
  isReviewKind,
} from "@/lib/coaching/entitlements";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  if (!isDatabaseReady()) return NextResponse.json({ error: "Coaching is not available right now." }, { status: 503 });

  const viewer = await resolveCoachingViewer();
  if (!viewer) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!viewer.entitlements.canMessageCoach) {
    return NextResponse.json({ error: "Coach messages are included with Growth and Executive.", requiredPlanId: "growth" }, { status: 403 });
  }

  const payload = (await request.json().catch(() => ({}))) as { body?: unknown; reviewKind?: unknown };
  const body = typeof payload.body === "string" ? payload.body.trim() : "";
  if (!body) return NextResponse.json({ error: "Write a message first." }, { status: 400 });
  if (body.length > MAX_MESSAGE_CHARS) {
    return NextResponse.json({ error: `Keep messages under ${MAX_MESSAGE_CHARS.toLocaleString()} characters. Paste long documents in parts.` }, { status: 400 });
  }
  const reviewKind = payload.reviewKind == null || payload.reviewKind === "" ? null : payload.reviewKind;
  if (reviewKind !== null && !isReviewKind(reviewKind)) return NextResponse.json({ error: "Unknown review type." }, { status: 400 });

  const limit = await rateLimit(`coach-msg:${viewer.userId}`, MAX_MEMBER_MESSAGES_PER_DAY, 24 * 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ error: "You have sent a lot of messages today. Your coach will reply to what is already in the thread." }, { status: 429 });

  const result = await postMemberMessage({ viewer, body, reviewKind });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  await logAppEvent("coach_message_sent", {
    accountId: viewer.accountId,
    userId: viewer.userId,
    metadataJson: { threadId: result.threadId, reviewKind, priority: viewer.entitlements.priorityReplies },
  });
  await sendNewMemberMessageNotification({
    threadId: result.threadId,
    memberLabel: viewer.firstName ? `${viewer.firstName} <${viewer.email}>` : viewer.email,
    planName: viewer.isStaff ? "Staff" : getReadablePlanName(viewer.planId),
    dueAt: result.replyDueAt,
    messageText: body,
    reviewLabel: reviewKind ? REVIEW_KIND_LABEL[reviewKind] : null,
  });

  return NextResponse.json({ ok: true, messageId: result.messageId, replyDueAt: result.replyDueAt?.toISOString() ?? null });
}
