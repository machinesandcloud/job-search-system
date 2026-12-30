import { describe, expect, it } from "vitest";
import { clampTime, parseTrackBatch, parseUA } from "./track-ingest";

const SID = "3f2b8c1e-5d4a-4b7e-9c1f-2a3b4c5d6e7f";
const PV = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const now = new Date("2026-12-30T12:00:00Z");

describe("parseUA", () => {
  it("recognises Meta in-app browsers", () => {
    expect(parseUA("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/490.0]")).toEqual({ browser: "Facebook app", os: "iOS", device: "mobile" });
    expect(parseUA("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 Instagram 360.0.0").browser).toBe("Instagram app");
  });
  it("flags crawlers, including Meta's link preview bot", () => {
    expect(parseUA("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)").device).toBe("bot");
    expect(parseUA("Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0").device).toBe("bot");
  });
  it("classifies ordinary browsers", () => {
    expect(parseUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15")).toEqual({ browser: "Safari", os: "macOS", device: "desktop" });
    expect(parseUA("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1").device).toBe("tablet");
  });
});

describe("parseTrackBatch", () => {
  it("rejects batches without a UUID session id or visitor id", () => {
    expect(parseTrackBatch({ sid: "nope", vid: "v" }, now)).toBeNull();
    expect(parseTrackBatch({ sid: SID }, now)).toBeNull();
    expect(parseTrackBatch(null, now)).toBeNull();
  });

  it("parses a full first batch", () => {
    const b = parseTrackBatch({
      sid: SID,
      vid: "visitor-1234",
      s: { lp: "/try/interview-score?utm_source=facebook&utm_campaign=zari_test1", us: "facebook", uc: "zari_test1", ux: "hook_v1", fb: true, pl: "Facebook_Mobile_Feed", ss: "fb", vw: 390, vh: 664, ret: false, wd: false },
      pvs: [{ id: PV, page: "/try/interview-score?utm_source=facebook", ref: "https://m.facebook.com/", t: now.getTime() - 1000 }],
      ends: [{ id: PV, a: 42_000, s: 64, dur: 51, lcp: 2380, cls: 0.02, inp: 120, ttfb: 540 }],
      ev: [
        { t: now.getTime() - 500, type: "field_input", pv: PV, path: "/try/interview-score", d: { k: "try.answer" } },
        { t: now.getTime(), type: "made_up_type", pv: PV, path: "/x", d: {} },
        { t: 1, type: "click", pv: "not-a-uuid", path: "/try/interview-score?x=1", d: { k: "try-submit", text: "mail me@x.io" } },
      ],
    }, now)!;
    expect(b.session).toMatchObject({ landingPath: "/try/interview-score", utmSource: "facebook", utmCampaign: "zari_test1", utmContent: "hook_v1", hasFbclid: true, placement: "Facebook_Mobile_Feed", viewportWidth: 390, isReturning: false });
    expect(b.pageViews).toEqual([{ id: PV, page: "/try/interview-score?utm_source=facebook", path: "/try/interview-score", referrer: "https://m.facebook.com/", title: null, createdAt: new Date(now.getTime() - 1000) }]);
    expect(b.pageEnds[0]).toEqual({ id: PV, activeMs: 42_000, maxScroll: 64, duration: 51, lcpMs: 2380, cls: 0.02, inpMs: 120, ttfbMs: 540 });
    expect(b.events.map((e) => e.type)).toEqual(["field_input", "click"]);
    // events store the clean path, implausible timestamps fall back to now, PII is masked
    expect(b.events[1]).toMatchObject({ page: "/try/interview-score", pageViewId: null, createdAt: now, data: { k: "try-submit", text: "mail [email]" } });
  });

  it("caps sizes and clamps values", () => {
    const b = parseTrackBatch({
      sid: SID,
      vid: "v".repeat(200),
      ends: [{ id: PV, a: -5, s: 900, dur: 1e9 }],
      ev: Array.from({ length: 150 }, () => ({ type: "scroll", path: "/", d: { k: "25" } })),
    }, now)!;
    expect(b.vid).toHaveLength(64);
    expect(b.session).toBeNull();
    expect(b.pageEnds[0]).toEqual({ id: PV, activeMs: 0, maxScroll: 100, duration: 86_400 });
    expect(b.events).toHaveLength(100);
  });

  it("keeps plausible client times only", () => {
    expect(clampTime(now.getTime() - 3600_000, now)).toEqual(new Date(now.getTime() - 3600_000));
    expect(clampTime(now.getTime() + 3600_000, now)).toEqual(now);
    expect(clampTime("x", now)).toEqual(now);
  });
});
