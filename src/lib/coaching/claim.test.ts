import { describe, expect, it } from "vitest";
import { claimRescheduleSlot, claimSlot, SlotConflictError, type ClaimStore, type ClaimTx, type NewBookingData } from "./claim";
import { computeOpenSlots, generateSlots, isOccupying } from "./slots";

type Row = { id: string; userId: string; startsAt: Date; status: string; holdExpiresAt: Date | null; activeSlotKey: string | null; kind: string; includedPeriodKey?: string | null };

/** In-memory store. `useLock: false` simulates two requests racing without the advisory lock. */
function memoryStore(opts: { cap: number; windows: Array<{ weekday: number; startMinute: number; endMinute: number }>; useLock?: boolean }) {
  const rows: Row[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  let seq = 0;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const tx: ClaimTx = {
    async expireStaleHolds(now) {
      for (const r of rows) {
        if (r.status === "held" && r.holdExpiresAt && r.holdExpiresAt.getTime() + 5 * 60_000 < now.getTime()) {
          r.status = "canceled";
          r.activeSlotKey = null;
        }
      }
    },
    async listWindows() {
      await tick();
      return opts.windows;
    },
    async getWeeklyCap() {
      return opts.cap;
    },
    async listOccupants() {
      await tick();
      return rows.map((r) => ({ id: r.id, startsAt: r.startsAt, status: r.status, holdExpiresAt: r.holdExpiresAt }));
    },
    async hasIncludedUsage(userId, periodKey, exclude) {
      return rows.some((r) => r.userId === userId && r.includedPeriodKey === periodKey && r.status !== "canceled" && r.id !== exclude);
    },
    async insertBooking(data) {
      await tick();
      if (rows.some((r) => r.activeSlotKey === data.activeSlotKey)) throw new SlotConflictError();
      const id = `b${++seq}`;
      rows.push({ id, userId: data.userId, startsAt: data.startsAt, status: data.status, holdExpiresAt: data.holdExpiresAt, activeSlotKey: data.activeSlotKey, kind: data.kind, includedPeriodKey: data.includedPeriodKey });
      return { id };
    },
    async moveBooking(bookingId, slot) {
      if (rows.some((r) => r.id !== bookingId && r.activeSlotKey === slot.activeSlotKey)) throw new SlotConflictError();
      const r = rows.find((x) => x.id === bookingId)!;
      r.startsAt = slot.startsAt;
      r.activeSlotKey = slot.activeSlotKey;
      r.status = "confirmed";
    },
  };
  const store: ClaimStore = {
    withLock(fn) {
      if (opts.useLock === false) return fn(tx);
      const run = chain.then(() => fn(tx));
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return { store, rows };
}

// Fri 2027-01-01 12:00Z. Tuesdays 9:00–12:00 CT → slots at 9, 10, 11 CST (15/16/17Z).
const NOW = new Date("2027-01-01T12:00:00Z");
const TUESDAY_MORNINGS = [{ weekday: 2, startMinute: 9 * 60, endMinute: 12 * 60 }];
const WEEKDAY_MORNINGS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 9 * 60, endMinute: 12 * 60 }));
const SLOT = new Date("2027-01-05T15:00:00Z");

function paid(userId: string): NewBookingData {
  return { userId, kind: "paid", status: "held", durationMinutes: 45, planAtBooking: "growth", priceCents: 11900, holdExpiresAt: new Date(NOW.getTime() + 31 * 60_000) };
}

describe("slot generation", () => {
  it("turns Central windows into 60-minute blocks within lead time and horizon", () => {
    const slots = generateSlots({ windows: TUESDAY_MORNINGS, now: NOW });
    expect(slots.slice(0, 3).map((s) => s.startsAt.toISOString())).toEqual([
      "2027-01-05T15:00:00.000Z",
      "2027-01-05T16:00:00.000Z",
      "2027-01-05T17:00:00.000Z",
    ]);
    expect(slots.every((s) => s.startsAt.getTime() >= NOW.getTime() + 24 * 3_600_000)).toBe(true);
    expect(slots.every((s) => s.startsAt.getTime() <= NOW.getTime() + 28 * 86_400_000)).toBe(true);
    expect(slots).toHaveLength(12); // 4 Tuesdays × 3
  });

  it("reports a full week and the next opening", () => {
    const occupants = [0, 1, 2].map((h) => ({ startsAt: new Date(SLOT.getTime() + h * 3_600_000), status: "confirmed" }));
    const open = computeOpenSlots({ windows: TUESDAY_MORNINGS, occupants, weeklyCap: 3, now: NOW });
    expect(open.fullWeeks).toEqual(["2027-01-04"]);
    expect(open.nextOpening?.toISOString()).toBe("2027-01-12T15:00:00.000Z");
  });

  it("unpaid holds stop occupying after 30 minutes (+5 min webhook grace)", () => {
    const hold = { startsAt: SLOT, status: "held", holdExpiresAt: new Date(NOW.getTime() + 31 * 60_000) };
    expect(isOccupying(hold, new Date(NOW.getTime() + 35 * 60_000))).toBe(true);
    expect(isOccupying(hold, new Date(NOW.getTime() + 37 * 60_000))).toBe(false);
    expect(isOccupying({ startsAt: SLOT, status: "canceled" }, NOW)).toBe(false);
  });
});

describe("atomic slot claim", () => {
  it("only one of many concurrent claims for the same slot wins", async () => {
    const { store, rows } = memoryStore({ cap: 10, windows: TUESDAY_MORNINGS });
    const results = await Promise.all(["u1", "u2", "u3", "u4", "u5"].map((u) => claimSlot(store, { requestedStart: SLOT, now: NOW, data: paid(u) })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "slot_taken")).toHaveLength(4);
    expect(rows.filter((r) => r.activeSlotKey)).toHaveLength(1);
  });

  it("the unique slot key still prevents double booking if the lock were missing", async () => {
    const { store, rows } = memoryStore({ cap: 10, windows: TUESDAY_MORNINGS, useLock: false });
    const results = await Promise.all(["u1", "u2", "u3"].map((u) => claimSlot(store, { requestedStart: SLOT, now: NOW, data: paid(u) })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it("never exceeds the weekly cap under concurrent claims for different slots", async () => {
    const { store, rows } = memoryStore({ cap: 10, windows: WEEKDAY_MORNINGS });
    // Week of Mon 2027-01-04: 15 slots (5 days × 3). 12 concurrent claims, cap 10.
    const week = generateSlots({ windows: WEEKDAY_MORNINGS, now: NOW }).filter((s) => s.weekKey === "2027-01-04").slice(0, 12);
    expect(week).toHaveLength(12);
    const results = await Promise.all(week.map((s, i) => claimSlot(store, { requestedStart: s.startsAt, now: NOW, data: paid(`u${i}`) })));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.filter((r) => !r.ok && r.reason === "week_full")).toHaveLength(2);
    expect(rows.filter((r) => r.activeSlotKey)).toHaveLength(10);
  });

  it("rejects times that are not open", async () => {
    const { store } = memoryStore({ cap: 10, windows: TUESDAY_MORNINGS });
    const offGrid = await claimSlot(store, { requestedStart: new Date("2027-01-05T15:30:00Z"), now: NOW, data: paid("u1") });
    const tooSoon = await claimSlot(store, { requestedStart: new Date("2027-01-01T15:00:00Z"), now: NOW, data: paid("u1") });
    expect(offGrid).toEqual({ ok: false, reason: "invalid_slot" });
    expect(tooSoon).toEqual({ ok: false, reason: "invalid_slot" });
  });

  it("a lapsed unpaid hold frees the slot for the next member", async () => {
    const { store, rows } = memoryStore({ cap: 10, windows: TUESDAY_MORNINGS });
    const first = await claimSlot(store, { requestedStart: SLOT, now: NOW, data: paid("u1") });
    expect(first.ok).toBe(true);
    const blocked = await claimSlot(store, { requestedStart: SLOT, now: new Date(NOW.getTime() + 20 * 60_000), data: paid("u2") });
    expect(blocked).toEqual({ ok: false, reason: "slot_taken" });
    const later = new Date(NOW.getTime() + 40 * 60_000);
    const second = await claimSlot(store, { requestedStart: SLOT, now: later, data: { ...paid("u2"), holdExpiresAt: new Date(later.getTime() + 31 * 60_000) } });
    expect(second.ok).toBe(true);
    expect(rows[0].status).toBe("canceled");
  });

  it("one included Executive session per month", async () => {
    const { store } = memoryStore({ cap: 10, windows: TUESDAY_MORNINGS });
    const included = (start: Date) =>
      claimSlot(store, {
        requestedStart: start,
        now: NOW,
        data: { userId: "exec", kind: "included", status: "confirmed", durationMinutes: 30, planAtBooking: "executive", priceCents: 0, holdExpiresAt: null, includedPeriodKey: "2027-01" },
      });
    expect((await included(SLOT)).ok).toBe(true);
    expect(await included(new Date("2027-01-12T15:00:00Z"))).toEqual({ ok: false, reason: "included_used" });
  });

  it("reschedule moves a booking without counting itself against the slot or cap", async () => {
    const { store, rows } = memoryStore({ cap: 1, windows: TUESDAY_MORNINGS });
    const first = await claimSlot(store, { requestedStart: SLOT, now: NOW, data: { ...paid("u1"), status: "confirmed", holdExpiresAt: null } });
    expect(first.ok).toBe(true);
    const moved = await claimRescheduleSlot(store, { bookingId: rows[0].id, userId: "u1", durationMinutes: 45, requestedStart: new Date("2027-01-05T16:00:00Z"), now: NOW });
    expect(moved.ok).toBe(true);
    expect(rows[0].activeSlotKey).toBe("2027-01-05T16:00:00.000Z");
  });
});
