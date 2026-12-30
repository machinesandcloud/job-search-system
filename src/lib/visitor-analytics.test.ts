import { describe, expect, it } from "vitest";
import {
  ActiveTimer,
  ClsAccumulator,
  RageClickDetector,
  SESSION_IDLE_MS,
  campaignKey,
  charsBucket,
  describeSelector,
  isMetaTraffic,
  maskPii,
  median,
  newMilestones,
  parseCampaignParams,
  parseStoredSession,
  pathOf,
  percentile,
  resolveSession,
  sanitizeEventData,
  scoreBucket,
  scrollPercent,
} from "./visitor-analytics";

const SID = "3f2b8c1e-5d4a-4b7e-9c1f-2a3b4c5d6e7f";

describe("resolveSession (30-minute inactivity sessions)", () => {
  const now = 1_800_000_000_000;
  it("starts a new session when nothing is stored", () => {
    expect(resolveSession(null, now, null)).toBe("new");
  });
  it("resumes within 30 minutes of the last hit", () => {
    expect(resolveSession({ id: SID, last: now - SESSION_IDLE_MS + 1000, ck: null, ok: true }, now, null)).toBe("resume");
  });
  it("starts a new session after 30 minutes idle", () => {
    expect(resolveSession({ id: SID, last: now - SESSION_IDLE_MS - 1, ok: true }, now, null)).toBe("new");
  });
  it("starts a new session when a different campaign arrives", () => {
    const stored = { id: SID, last: now - 1000, ck: "facebook|zari_test1|a_v1", ok: true };
    expect(resolveSession(stored, now, "facebook|zari_test1|b_v1")).toBe("new");
    expect(resolveSession(stored, now, "facebook|zari_test1|a_v1")).toBe("resume");
    // no campaign on this URL (internal navigation) keeps the session
    expect(resolveSession(stored, now, null)).toBe("resume");
  });
  it("never resumes a session the server has not confirmed", () => {
    expect(resolveSession({ id: SID, last: now - 1000, ok: false }, now, null)).toBe("new");
  });
  it("treats a clock far in the future as a new session", () => {
    expect(resolveSession({ id: SID, last: now + SESSION_IDLE_MS * 2, ok: true }, now, null)).toBe("new");
  });
  it("parses stored sessions defensively", () => {
    expect(parseStoredSession("not json")).toBeNull();
    expect(parseStoredSession(JSON.stringify({ id: "abc", last: 1 }))).toBeNull();
    expect(parseStoredSession(JSON.stringify({ id: SID, last: 5, ck: "x", ok: true }))).toEqual({ id: SID, last: 5, ck: "x", ok: true });
  });
});

describe("parseCampaignParams (UTM + Meta params)", () => {
  it("reads full UTMs and fbclid", () => {
    const p = parseCampaignParams("https://zaricoach.com/try/interview-score?utm_source=facebook&utm_medium=paid&utm_campaign=zari_test1&utm_content=hook_v1&utm_term=Facebook_Mobile_Feed&fbclid=IwAR123");
    expect(p).toMatchObject({ source: "facebook", medium: "paid", campaign: "zari_test1", content: "hook_v1", term: "Facebook_Mobile_Feed", hasFbclid: true });
    // utm_term={{placement}} is recognised as a placement, and implies the site
    expect(p.placement).toBe("Facebook_Mobile_Feed");
    expect(p.siteSource).toBe("fb");
  });
  it("supports explicit placement / site_source_name params", () => {
    const p = parseCampaignParams("/try/resume-rewrite?utm_source=facebook&placement=Instagram_Stories&site_source_name=ig");
    expect(p.placement).toBe("Instagram_Stories");
    expect(p.siteSource).toBe("ig");
  });
  it("maps utm_source={{site_source_name}} values", () => {
    expect(parseCampaignParams("/?utm_source=ig&utm_campaign=c").siteSource).toBe("ig");
  });
  it("ignores unfilled Meta macros and strips markup", () => {
    const p = parseCampaignParams('/?utm_source=facebook&placement={{placement}}&utm_content=<b>"x"</b>');
    expect(p.placement).toBeNull();
    expect(p.content).toBe("bx/b");
  });
  it("does not treat ordinary utm_term values as placements", () => {
    expect(parseCampaignParams("/?utm_term=career+coach").placement).toBeNull();
  });
  it("returns empty values for a bad URL", () => {
    expect(parseCampaignParams("http://[bad").hasFbclid).toBe(false);
  });
  it("builds campaign keys only when a campaign is present", () => {
    expect(campaignKey({ source: null, campaign: null, content: null })).toBeNull();
    expect(campaignKey({ source: "Facebook", campaign: "Z1", content: null })).toBe("facebook|z1|");
  });
  it("classifies Meta traffic", () => {
    expect(isMetaTraffic({ utmSource: "Facebook" })).toBe(true);
    expect(isMetaTraffic({ utmSource: "google", hasFbclid: true })).toBe(true);
    expect(isMetaTraffic({ utmSource: "newsletter" })).toBe(false);
  });
  it("normalises paths", () => {
    expect(pathOf("/try/interview-score/?utm_source=x#top")).toBe("/try/interview-score");
    expect(pathOf("/")).toBe("/");
    expect(pathOf(null)).toBe("/");
  });
});

describe("privacy", () => {
  it("masks emails and long numbers", () => {
    expect(maskPii("Contact jane.doe@example.com or 4155551234")).toBe("Contact [email] or [num]");
  });
  it("sanitizes event data to a flat, capped blob", () => {
    const out = sanitizeEventData({ k: "try.answer", v: "50-149", n: 3, ok: true, nested: { a: 1 }, "bad key": "x", big: "y".repeat(500), inf: Infinity, mail: "me@x.io" });
    expect(out).toEqual({ k: "try.answer", v: "50-149", n: 3, ok: true, big: "y".repeat(200), mail: "[email]" });
    expect(sanitizeEventData(null)).toBeNull();
    expect(sanitizeEventData(["a"])).toBeNull();
  });
  it("buckets characters and scores", () => {
    expect([0, 1, 49, 50, 149, 150, 399, 400, 999, 1000].map(charsBucket)).toEqual(["0", "1-49", "1-49", "50-149", "50-149", "150-399", "150-399", "400-999", "400-999", "1000+"]);
    expect([0, 3.9, 4, 5, 6, 7, 8, 10].map(scoreBucket)).toEqual(["0-3", "0-3", "4-5", "4-5", "6-7", "6-7", "8-10", "8-10"]);
    expect(scoreBucket("x")).toBeNull();
  });
});

describe("RageClickDetector (3+ clicks / 600 ms / same spot)", () => {
  it("fires once on the third quick click in the same spot", () => {
    const d = new RageClickDetector();
    expect(d.click(0, 100, 100)).toBe(0);
    expect(d.click(150, 104, 98)).toBe(0);
    expect(d.click(300, 101, 103)).toBe(3);
    expect(d.click(400, 100, 100)).toBe(0); // same flurry, not reported twice
  });
  it("does not fire when clicks are too slow", () => {
    const d = new RageClickDetector();
    d.click(0, 10, 10);
    d.click(400, 10, 10);
    expect(d.click(700, 10, 10)).toBe(0);
  });
  it("does not fire when clicks move away", () => {
    const d = new RageClickDetector();
    d.click(0, 10, 10);
    d.click(100, 80, 10);
    expect(d.click(200, 150, 10)).toBe(0);
  });
  it("starts a new burst after a gap and can fire again", () => {
    const d = new RageClickDetector();
    d.click(0, 0, 0); d.click(100, 0, 0); d.click(200, 0, 0);
    d.click(5000, 0, 0); d.click(5100, 0, 0);
    expect(d.click(5200, 0, 0)).toBe(3);
  });
});

describe("ActiveTimer (visible, recently active time)", () => {
  it("counts visible time capped at 30 s past the last interaction", () => {
    const t = new ActiveTimer(0, true);
    t.activity(10_000);          // +10 s
    t.activity(100_000);         // idle 90 s -> +30 s
    expect(t.total(105_000)).toBe(45_000);
  });
  it("stops counting while hidden", () => {
    const t = new ActiveTimer(0, true);
    t.setVisible(false, 5_000);  // +5 s
    t.setVisible(true, 60_000);  // hidden, +0
    expect(t.total(62_000)).toBe(7_000);
  });
  it("total() does not mutate", () => {
    const t = new ActiveTimer(0, true);
    expect(t.total(1000)).toBe(1000);
    expect(t.total(1000)).toBe(1000);
  });
});

describe("scroll + CLS", () => {
  it("computes scroll percent and milestones", () => {
    expect(scrollPercent(0, 800, 800)).toBe(100); // no scrollable area
    expect(scrollPercent(600, 800, 2000)).toBe(50);
    expect(scrollPercent(1190, 800, 2000)).toBe(100); // ≥ 98% rounds to 100
    const seen = new Set<number>();
    expect(newMilestones(60, seen)).toEqual([25, 50]);
    expect(newMilestones(60, seen)).toEqual([]);
    expect(newMilestones(100, seen)).toEqual([75, 100]);
  });
  it("takes the largest session window and ignores input-driven shifts", () => {
    const c = new ClsAccumulator();
    c.add(100, 0.05, false);
    c.add(500, 0.05, false);   // same window: 0.10
    c.add(800, 0.5, true);     // ignored (recent input)
    c.add(3000, 0.04, false);  // new window: 0.04
    expect(c.value).toBeCloseTo(0.1);
    c.add(3500, 0.08, false);  // window grows to 0.12
    expect(c.value).toBeCloseTo(0.12);
  });
});

describe("aggregation math", () => {
  it("matches Postgres percentile_cont", () => {
    expect(percentile([1, 2, 3, 4], 0.75)).toBeCloseTo(3.25);
    expect(percentile([5], 0.75)).toBe(5);
    expect(percentile([], 0.5)).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
  it("describes selectors from the nearest stable anchor", () => {
    expect(describeSelector([{ tag: "SPAN", nth: 2 }, { tag: "DIV" }, { tag: "SECTION", section: "pricing" }])).toBe("[section=pricing] > div > span:nth-of-type(2)");
    expect(describeSelector([{ tag: "SVG" }, { tag: "BUTTON", track: "try-submit" }])).toBe("[data-track=try-submit] > svg");
  });
});
