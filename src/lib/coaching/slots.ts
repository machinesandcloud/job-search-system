/**
 * Turns admin availability windows (US Central wall clock) into concrete
 * bookable slots, and applies the weekly cap. Pure — no database access.
 */
import {
  addCalendarDays,
  getCoachWeekKey,
  getZonedParts,
  zonedTimeToUtc,
} from "@/lib/coaching/time";
import {
  BOOKING_HORIZON_DAYS,
  HOLD_GRACE_MINUTES,
  MIN_BOOKING_LEAD_HOURS,
  PAID_SESSION_MINUTES,
} from "@/lib/coaching/entitlements";

export type AvailabilityWindowInput = {
  weekday: number;
  startMinute: number;
  endMinute: number;
  active?: boolean;
};

/** Each slot reserves a 60-minute block: a 45-minute session plus buffer. */
export const SLOT_BLOCK_MINUTES = 60;

export type SlotOccupant = {
  id?: string;
  startsAt: Date;
  status: string;
  holdExpiresAt?: Date | null;
};

export type Slot = { startsAt: Date; endsAt: Date; key: string; weekKey: string };

export const ACTIVE_BOOKING_STATUSES = ["held", "paid", "confirmed", "completed", "no_show"] as const;

export function slotKey(startsAt: Date) {
  return startsAt.toISOString();
}

/** A booking occupies its slot (and counts toward the weekly cap) unless canceled or its hold lapsed. */
export function isOccupying(b: SlotOccupant, now: Date) {
  if (!(ACTIVE_BOOKING_STATUSES as readonly string[]).includes(b.status)) return false;
  if (b.status === "held") {
    if (!b.holdExpiresAt) return false;
    return b.holdExpiresAt.getTime() + HOLD_GRACE_MINUTES * 60_000 > now.getTime();
  }
  return true;
}

export function validateWindow(w: AvailabilityWindowInput): string | null {
  if (!Number.isInteger(w.weekday) || w.weekday < 0 || w.weekday > 6) return "Weekday must be 0-6.";
  if (!Number.isInteger(w.startMinute) || !Number.isInteger(w.endMinute)) return "Times must be whole minutes.";
  if (w.startMinute < 0 || w.endMinute > 24 * 60) return "Times must be within the day.";
  if (w.endMinute - w.startMinute < PAID_SESSION_MINUTES) return "A window must be at least 45 minutes long.";
  return null;
}

/** All candidate slots from the windows between now+lead and now+horizon, ascending. */
export function generateSlots(input: {
  windows: AvailabilityWindowInput[];
  now: Date;
  leadHours?: number;
  horizonDays?: number;
}): Slot[] {
  const leadHours = input.leadHours ?? MIN_BOOKING_LEAD_HOURS;
  const horizonDays = input.horizonDays ?? BOOKING_HORIZON_DAYS;
  const earliest = input.now.getTime() + leadHours * 3_600_000;
  const latest = input.now.getTime() + horizonDays * 86_400_000;
  const windows = input.windows.filter((w) => w.active !== false && !validateWindow(w));
  if (!windows.length) return [];

  const today = getZonedParts(input.now);
  const seen = new Set<string>();
  const slots: Slot[] = [];
  for (let offset = 0; offset <= horizonDays + 1; offset += 1) {
    const day = addCalendarDays(today, offset);
    for (const w of windows) {
      if (w.weekday !== day.weekday) continue;
      for (let m = w.startMinute; m + PAID_SESSION_MINUTES <= w.endMinute; m += SLOT_BLOCK_MINUTES) {
        const startsAt = zonedTimeToUtc({ year: day.year, month: day.month, day: day.day, hour: Math.floor(m / 60), minute: m % 60 });
        const t = startsAt.getTime();
        if (t < earliest || t > latest) continue;
        const key = slotKey(startsAt);
        if (seen.has(key)) continue;
        seen.add(key);
        slots.push({ startsAt, endsAt: new Date(t + PAID_SESSION_MINUTES * 60_000), key, weekKey: getCoachWeekKey(startsAt) });
      }
    }
  }
  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

function overlaps(aStart: number, bStart: number) {
  return Math.abs(aStart - bStart) < SLOT_BLOCK_MINUTES * 60_000;
}

export type SlotAvailability = {
  slots: Slot[];
  /** Week keys that have reached the cap. */
  fullWeeks: string[];
  /** First open slot, if any (used for "next opening"). */
  nextOpening: Date | null;
};

/** Removes slots that are taken or in a full week. */
export function computeOpenSlots(input: {
  windows: AvailabilityWindowInput[];
  occupants: SlotOccupant[];
  weeklyCap: number;
  now: Date;
  excludeBookingId?: string;
}): SlotAvailability {
  const live = input.occupants.filter((b) => (!input.excludeBookingId || b.id !== input.excludeBookingId) && isOccupying(b, input.now));
  const perWeek = new Map<string, number>();
  for (const b of live) {
    const wk = getCoachWeekKey(b.startsAt);
    perWeek.set(wk, (perWeek.get(wk) || 0) + 1);
  }
  const all = generateSlots({ windows: input.windows, now: input.now });
  const fullWeeks = new Set<string>();
  const open = all.filter((slot) => {
    if ((perWeek.get(slot.weekKey) || 0) >= input.weeklyCap) {
      fullWeeks.add(slot.weekKey);
      return false;
    }
    return !live.some((b) => overlaps(b.startsAt.getTime(), slot.startsAt.getTime()));
  });
  return { slots: open, fullWeeks: [...fullWeeks].sort(), nextOpening: open[0]?.startsAt ?? null };
}

export type ClaimDecision =
  | { ok: true; slot: Slot }
  | { ok: false; reason: "invalid_slot" | "slot_taken" | "week_full" };

/** Decision for one requested start time, given the current (locked) state. */
export function decideClaim(input: {
  requestedStart: Date;
  windows: AvailabilityWindowInput[];
  occupants: SlotOccupant[];
  weeklyCap: number;
  now: Date;
  excludeBookingId?: string;
}): ClaimDecision {
  const key = slotKey(input.requestedStart);
  const slot = generateSlots({ windows: input.windows, now: input.now }).find((s) => s.key === key);
  if (!slot) return { ok: false, reason: "invalid_slot" };
  const live = input.occupants.filter((b) => (!input.excludeBookingId || b.id !== input.excludeBookingId) && isOccupying(b, input.now));
  if (live.some((b) => overlaps(b.startsAt.getTime(), slot.startsAt.getTime()))) return { ok: false, reason: "slot_taken" };
  const inWeek = live.filter((b) => getCoachWeekKey(b.startsAt) === slot.weekKey).length;
  if (inWeek >= input.weeklyCap) return { ok: false, reason: "week_full" };
  return { ok: true, slot };
}

export const CLAIM_ERROR_MESSAGES: Record<"invalid_slot" | "slot_taken" | "week_full", string> = {
  invalid_slot: "That time is not open for booking. Pick another slot.",
  slot_taken: "Someone just booked that time. Pick another slot.",
  week_full: "That week is full. Pick a time in another week.",
};
