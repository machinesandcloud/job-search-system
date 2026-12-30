import { NextRequest, NextResponse } from "next/server";
import { ensureSameOrigin } from "@/lib/utils";
import { requireCoachAdminActor } from "@/lib/coach-admin-auth";
import { replaceAvailabilityWindows, saveCoachSettings } from "@/lib/coaching/service";
import { validateWindow, type AvailabilityWindowInput } from "@/lib/coaching/slots";

export const runtime = "nodejs";

/** Availability windows, weekly cap and coach bio. Admin role only. */
export async function POST(request: NextRequest) {
  if (!ensureSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const { session } = await requireCoachAdminActor("admin");
  const payload = (await request.json().catch(() => ({}))) as { weeklyCap?: unknown; bio?: unknown; windows?: unknown };

  let weeklyCap: number | undefined;
  if (payload.weeklyCap !== undefined) {
    const n = Number(payload.weeklyCap);
    if (!Number.isInteger(n) || n < 0 || n > 100) return NextResponse.json({ error: "Weekly cap must be a whole number from 0 to 100." }, { status: 400 });
    weeklyCap = n;
  }
  let bio: string | undefined;
  if (payload.bio !== undefined) {
    if (typeof payload.bio !== "string") return NextResponse.json({ error: "Bio must be text." }, { status: 400 });
    bio = payload.bio.trim().slice(0, 1200);
  }
  let windows: AvailabilityWindowInput[] | undefined;
  if (payload.windows !== undefined) {
    if (!Array.isArray(payload.windows) || payload.windows.length > 50) return NextResponse.json({ error: "Invalid windows." }, { status: 400 });
    windows = [];
    for (const raw of payload.windows as Array<Record<string, unknown>>) {
      const w = { weekday: Number(raw.weekday), startMinute: Number(raw.startMinute), endMinute: Number(raw.endMinute), active: raw.active !== false };
      const error = validateWindow(w);
      if (error) return NextResponse.json({ error }, { status: 400 });
      windows.push(w);
    }
  }

  if (weeklyCap !== undefined || bio !== undefined) await saveCoachSettings({ weeklyCap, bio, updatedBy: session.email });
  if (windows) await replaceAvailabilityWindows(windows);
  return NextResponse.json({ ok: true });
}
