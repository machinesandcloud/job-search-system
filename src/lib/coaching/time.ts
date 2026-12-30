/**
 * Time helpers for human coaching. All coach-side rules (business days, reply
 * deadlines, availability windows, weekly caps) are defined in US Central time
 * (America/Chicago), DST-aware, with no external date library.
 */

export const COACH_TIME_ZONE = "America/Chicago";

const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;

export type ZonedParts = {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
};

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string) {
  let fmt = partsFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    partsFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function getZonedParts(date: Date, timeZone = COACH_TIME_ZONE): ZonedParts {
  const parts = partsFormatter(timeZone).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "0";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: WEEKDAYS[get("weekday")] ?? 0,
  };
}

/** Offset (zone wall clock minus UTC) in minutes at the given instant. */
function zoneOffsetMinutes(date: Date, timeZone: string) {
  const p = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / MINUTE);
}

/**
 * The UTC instant for a wall-clock time in the zone. For the skipped hour at a
 * spring-forward transition the result lands just after the gap; for the
 * repeated hour in the fall the earlier instant is returned.
 */
export function zonedTimeToUtc(
  input: { year: number; month: number; day: number; hour?: number; minute?: number },
  timeZone = COACH_TIME_ZONE,
): Date {
  const naive = Date.UTC(input.year, input.month - 1, input.day, input.hour ?? 0, input.minute ?? 0);
  let guess = naive - zoneOffsetMinutes(new Date(naive), timeZone) * MINUTE;
  const second = naive - zoneOffsetMinutes(new Date(guess), timeZone) * MINUTE;
  if (second !== guess) guess = Math.min(guess, second);
  return new Date(guess);
}

/** Calendar date (year/month/day) shifted by whole days, in the proleptic calendar. */
export function addCalendarDays(d: { year: number; month: number; day: number }, days: number) {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + days));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), weekday: t.getUTCDay() };
}

export function isBusinessWeekday(weekday: number) {
  return weekday >= 1 && weekday <= 5;
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** US Central calendar month key, e.g. "2027-01". Used for review caps and included sessions. */
export function getCoachPeriodKey(date: Date) {
  const p = getZonedParts(date);
  return `${p.year}-${pad(p.month)}`;
}

/** Monday (US Central) of the week containing `date`, e.g. "2027-01-04". */
export function getCoachWeekKey(date: Date) {
  const p = getZonedParts(date);
  const back = (p.weekday + 6) % 7; // days since Monday
  const monday = addCalendarDays(p, -back);
  return `${monday.year}-${pad(monday.month)}-${pad(monday.day)}`;
}

/** UTC bounds [start, end) of the US Central week identified by a week key. */
export function getCoachWeekBounds(weekKey: string) {
  const [y, m, d] = weekKey.split("-").map(Number);
  const start = zonedTimeToUtc({ year: y, month: m, day: d });
  const next = addCalendarDays({ year: y, month: m, day: d }, 7);
  const end = zonedTimeToUtc(next);
  return { start, end };
}

/** UTC instant of midnight (US Central) at the start of the day containing `date`. */
function startOfCoachDay(date: Date) {
  const p = getZonedParts(date);
  return zonedTimeToUtc({ year: p.year, month: p.month, day: p.day });
}

function startOfNextCoachDay(date: Date) {
  const p = getZonedParts(date);
  return zonedTimeToUtc(addCalendarDays(p, 1));
}

/**
 * Standard reply deadline: one business day = 24 hours of Monday–Friday time
 * (US Central). Weekend time does not count.
 *  - Tue 10:00 → Wed 10:00
 *  - Fri 15:00 → Mon 15:00
 *  - Sat 11:00 → counting starts Mon 00:00 → due Tue 00:00 (end of Monday)
 */
export function addBusinessDayDeadline(from: Date, businessDays = 1): Date {
  let remaining = businessDays * DAY_MINUTES * MINUTE;
  let cursor = new Date(from.getTime());
  // Guard: at most ~3 weeks of iterations.
  for (let i = 0; i < 40 && remaining > 0; i += 1) {
    const p = getZonedParts(cursor);
    const dayEnd = startOfNextCoachDay(cursor);
    if (!isBusinessWeekday(p.weekday)) {
      cursor = dayEnd;
      continue;
    }
    const available = dayEnd.getTime() - cursor.getTime();
    if (remaining <= available) {
      return new Date(cursor.getTime() + remaining);
    }
    remaining -= available;
    cursor = dayEnd;
  }
  return cursor;
}

/** Executive priority cutoff: messages before 2pm CT on a business day get a same-day reply. */
export const PRIORITY_CUTOFF_HOUR = 14;

/**
 * Reply deadline for a member message.
 *  - Growth: one business day (see addBusinessDayDeadline).
 *  - Executive (priority): sent on a business day before 2pm CT → end of that
 *    day (11:59:59 pm CT); otherwise the standard one-business-day deadline.
 */
export function computeReplyDeadline(sentAt: Date, options: { priority?: boolean } = {}): Date {
  const standard = addBusinessDayDeadline(sentAt, 1);
  if (!options.priority) return standard;
  const p = getZonedParts(sentAt);
  if (isBusinessWeekday(p.weekday) && p.hour < PRIORITY_CUTOFF_HOUR) {
    const sameDayEnd = new Date(startOfNextCoachDay(sentAt).getTime() - 1000);
    return sameDayEnd.getTime() < standard.getTime() ? sameDayEnd : standard;
  }
  return standard;
}

export function isOverdue(dueAt: Date | null | undefined, now = new Date()) {
  return Boolean(dueAt && dueAt.getTime() < now.getTime());
}

export { startOfCoachDay };
