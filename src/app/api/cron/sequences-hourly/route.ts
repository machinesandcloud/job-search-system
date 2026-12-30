// Cron: runs hourly (netlify/functions/cron-hourly.mts).
// 1. Enrolls abandoned checkouts (checkout_started with no completion after ~1h).
// 2. Sends due steps for time-sensitive sequences only (HOURLY_SEQUENCES); everything
//    else keeps its daily 7am CT cadence. Steps are claimed atomically, so this can
//    overlap the daily run without double-sending.
// 3. Coaching: 24h session reminders and release of lapsed unpaid booking holds.

import { NextResponse } from "next/server";
import { HOURLY_SEQUENCES, processSequenceQueue } from "@/lib/email-sequences";
import { sweepAbandonedCheckouts } from "@/lib/checkout-recovery";
import { runCoachingHourly } from "@/lib/coaching/bookings";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const results: Record<string, unknown> = {};
  try {
    results.recovery = await sweepAbandonedCheckouts();
  } catch (err) {
    console.error("[cron/sequences-hourly] sweep error:", err);
    results.recoveryError = true;
  }
  try {
    results.queue = await processSequenceQueue({ sequences: HOURLY_SEQUENCES });
  } catch (err) {
    console.error("[cron/sequences-hourly] queue error:", err);
    results.queueError = true;
  }
  try {
    // 24h session reminders + release of lapsed unpaid booking holds.
    results.coaching = await runCoachingHourly();
  } catch (err) {
    console.error("[cron/sequences-hourly] coaching error:", err);
    results.coachingError = true;
  }
  return NextResponse.json({ ok: true, ...results });
}
