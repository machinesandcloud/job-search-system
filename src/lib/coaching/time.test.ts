import { describe, expect, it } from "vitest";
import {
  addBusinessDayDeadline,
  computeReplyDeadline,
  getCoachPeriodKey,
  getCoachWeekBounds,
  getCoachWeekKey,
  isOverdue,
  zonedTimeToUtc,
} from "./time";

const iso = (d: Date) => d.toISOString();

describe("coach business-day deadlines (US Central)", () => {
  it("weekday message is due the same time next business day", () => {
    // Tue 2027-01-05 10:00 CST = 16:00Z
    expect(iso(addBusinessDayDeadline(new Date("2027-01-05T16:00:00Z")))).toBe("2027-01-06T16:00:00.000Z");
  });

  it("Friday afternoon rolls over the weekend to Monday", () => {
    // Fri 15:00 CST → Mon 15:00 CST
    expect(iso(addBusinessDayDeadline(new Date("2027-01-08T21:00:00Z")))).toBe("2027-01-11T21:00:00.000Z");
  });

  it("weekend message is due at the end of Monday", () => {
    // Sat 11:00 CST → counting starts Mon 00:00 → due Tue 00:00 CST (06:00Z)
    expect(iso(addBusinessDayDeadline(new Date("2027-01-09T17:00:00Z")))).toBe("2027-01-12T06:00:00.000Z");
    // Sun late night behaves the same
    expect(iso(addBusinessDayDeadline(new Date("2027-01-11T05:30:00Z")))).toBe("2027-01-12T06:00:00.000Z");
  });

  it("handles the spring-forward DST change", () => {
    // Fri 2027-03-12 10:00 CST (16:00Z); DST starts Sun 2027-03-14 → Mon 10:00 CDT = 15:00Z
    expect(iso(addBusinessDayDeadline(new Date("2027-03-12T16:00:00Z")))).toBe("2027-03-15T15:00:00.000Z");
  });

  it("Executive before 2pm CT on a weekday is due the same day", () => {
    // Tue 10:00 CST → Tue 23:59:59 CST
    expect(iso(computeReplyDeadline(new Date("2027-01-05T16:00:00Z"), { priority: true }))).toBe("2027-01-06T05:59:59.000Z");
    // 1:59pm still counts
    expect(iso(computeReplyDeadline(new Date("2027-01-05T19:59:00Z"), { priority: true }))).toBe("2027-01-06T05:59:59.000Z");
  });

  it("Executive after 2pm CT or on a weekend falls back to one business day", () => {
    expect(iso(computeReplyDeadline(new Date("2027-01-05T21:00:00Z"), { priority: true }))).toBe("2027-01-06T21:00:00.000Z");
    expect(iso(computeReplyDeadline(new Date("2027-01-09T17:00:00Z"), { priority: true }))).toBe("2027-01-12T06:00:00.000Z");
  });

  it("Growth (no priority) uses the standard rule even before 2pm", () => {
    expect(iso(computeReplyDeadline(new Date("2027-01-05T16:00:00Z")))).toBe("2027-01-06T16:00:00.000Z");
  });

  it("flags overdue only after the deadline", () => {
    const due = new Date("2027-01-06T16:00:00Z");
    expect(isOverdue(due, new Date("2027-01-06T15:59:59Z"))).toBe(false);
    expect(isOverdue(due, new Date("2027-01-06T16:00:01Z"))).toBe(true);
    expect(isOverdue(null)).toBe(false);
  });
});

describe("coach calendar keys", () => {
  it("weeks start Monday in US Central", () => {
    expect(getCoachWeekKey(new Date("2027-01-11T05:30:00Z"))).toBe("2027-01-04"); // Sun 23:30 CST
    expect(getCoachWeekKey(new Date("2027-01-11T06:00:00Z"))).toBe("2027-01-11"); // Mon 00:00 CST
    const { start, end } = getCoachWeekBounds("2027-01-04");
    expect(iso(start)).toBe("2027-01-04T06:00:00.000Z");
    expect(iso(end)).toBe("2027-01-11T06:00:00.000Z");
  });

  it("months are US Central calendar months", () => {
    expect(getCoachPeriodKey(new Date("2027-02-01T05:30:00Z"))).toBe("2027-01");
    expect(getCoachPeriodKey(new Date("2027-02-01T06:00:00Z"))).toBe("2027-02");
  });

  it("converts Central wall clock to UTC across DST", () => {
    expect(iso(zonedTimeToUtc({ year: 2027, month: 1, day: 5, hour: 9 }))).toBe("2027-01-05T15:00:00.000Z");
    expect(iso(zonedTimeToUtc({ year: 2027, month: 7, day: 6, hour: 9 }))).toBe("2027-07-06T14:00:00.000Z");
  });
});
