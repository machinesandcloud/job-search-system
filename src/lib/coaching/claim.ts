/**
 * Atomic slot claim. All claims run under one coach-wide lock (a Postgres
 * transaction-scoped advisory lock in production), so the "is the slot free /
 * is the week under the cap" check and the insert can never interleave. The
 * unique `activeSlotKey` column is a second, database-level guard.
 */
import { decideClaim, slotKey, type AvailabilityWindowInput, type Slot, type SlotOccupant } from "@/lib/coaching/slots";

export type ClaimFailure = "invalid_slot" | "slot_taken" | "week_full" | "included_used";

export type NewBookingData = {
  userId: string;
  accountId?: string | null;
  kind: "paid" | "included";
  status: "held" | "confirmed";
  durationMinutes: number;
  planAtBooking: string | null;
  priceCents: number;
  holdExpiresAt: Date | null;
  memberNote?: string | null;
  /** For included sessions: the US Central month the session is counted in. */
  includedPeriodKey?: string | null;
};

export interface ClaimTx {
  expireStaleHolds(now: Date): Promise<void>;
  listWindows(): Promise<AvailabilityWindowInput[]>;
  getWeeklyCap(): Promise<number>;
  /** Bookings that might occupy slots around the requested time (any status; filtered here). */
  listOccupants(around: Date): Promise<SlotOccupant[]>;
  hasIncludedUsage(userId: string, periodKey: string, excludeBookingId?: string): Promise<boolean>;
  insertBooking(data: NewBookingData & { startsAt: Date; endsAt: Date; weekKey: string; activeSlotKey: string }): Promise<{ id: string }>;
  moveBooking(bookingId: string, slot: { startsAt: Date; endsAt: Date; weekKey: string; activeSlotKey: string; includedPeriodKey?: string | null }): Promise<void>;
}

export interface ClaimStore {
  withLock<T>(fn: (tx: ClaimTx) => Promise<T>): Promise<T>;
}

export type ClaimResult =
  | { ok: true; bookingId: string; slot: Slot }
  | { ok: false; reason: ClaimFailure };

/** Thrown by stores when the unique slot constraint fires. */
export class SlotConflictError extends Error {
  constructor() {
    super("slot_conflict");
  }
}

export async function claimSlot(
  store: ClaimStore,
  input: { requestedStart: Date; now: Date; data: NewBookingData },
): Promise<ClaimResult> {
  try {
    return await store.withLock(async (tx) => {
      await tx.expireStaleHolds(input.now);
      const [windows, weeklyCap, occupants] = await Promise.all([
        tx.listWindows(),
        tx.getWeeklyCap(),
        tx.listOccupants(input.requestedStart),
      ]);
      const decision = decideClaim({ requestedStart: input.requestedStart, windows, occupants, weeklyCap, now: input.now });
      if (!decision.ok) return decision;

      if (input.data.kind === "included" && input.data.includedPeriodKey) {
        if (await tx.hasIncludedUsage(input.data.userId, input.data.includedPeriodKey)) {
          return { ok: false as const, reason: "included_used" as const };
        }
      }

      const durationMs = input.data.durationMinutes * 60_000;
      const created = await tx.insertBooking({
        ...input.data,
        startsAt: decision.slot.startsAt,
        endsAt: new Date(decision.slot.startsAt.getTime() + durationMs),
        weekKey: decision.slot.weekKey,
        activeSlotKey: slotKey(decision.slot.startsAt),
      });
      return { ok: true as const, bookingId: created.id, slot: decision.slot };
    });
  } catch (error) {
    if (error instanceof SlotConflictError) return { ok: false, reason: "slot_taken" };
    throw error;
  }
}

/** Moves an existing booking to a new slot under the same lock (used for reschedule). */
export async function claimRescheduleSlot(
  store: ClaimStore,
  input: {
    bookingId: string;
    userId: string;
    durationMinutes: number;
    requestedStart: Date;
    now: Date;
    includedPeriodKey?: string | null;
  },
): Promise<ClaimResult> {
  try {
    return await store.withLock(async (tx) => {
      await tx.expireStaleHolds(input.now);
      const [windows, weeklyCap, occupants] = await Promise.all([
        tx.listWindows(),
        tx.getWeeklyCap(),
        tx.listOccupants(input.requestedStart),
      ]);
      const decision = decideClaim({
        requestedStart: input.requestedStart,
        windows,
        occupants,
        weeklyCap,
        now: input.now,
        excludeBookingId: input.bookingId,
      });
      if (!decision.ok) return decision;
      if (input.includedPeriodKey && (await tx.hasIncludedUsage(input.userId, input.includedPeriodKey, input.bookingId))) {
        return { ok: false as const, reason: "included_used" as const };
      }
      await tx.moveBooking(input.bookingId, {
        startsAt: decision.slot.startsAt,
        endsAt: new Date(decision.slot.startsAt.getTime() + input.durationMinutes * 60_000),
        weekKey: decision.slot.weekKey,
        activeSlotKey: slotKey(decision.slot.startsAt),
        includedPeriodKey: input.includedPeriodKey ?? null,
      });
      return { ok: true as const, bookingId: input.bookingId, slot: decision.slot };
    });
  } catch (error) {
    if (error instanceof SlotConflictError) return { ok: false, reason: "slot_taken" };
    throw error;
  }
}
