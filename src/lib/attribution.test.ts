import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION_MAX_COOKIE_BYTES,
  attributionSourceKey,
  attributionToStripeMetadata,
  deriveSourceKey,
  mergeAttribution,
  parseAttributionCookie,
  readAttributionFromCookieHeader,
  serializeAttribution,
  touchFromLocation,
  type Attribution,
} from "./attribution";

const now = new Date("2026-12-26T12:00:00.000Z");

describe("touchFromLocation", () => {
  it("captures utm, fbclid, landing path and an external referrer without query strings", () => {
    const touch = touchFromLocation({
      href: "https://zaricoach.com/try/interview-score?utm_source=Facebook&utm_medium=paid&utm_campaign=launch&utm_content=ad1&fbclid=abc123",
      referrer: "https://l.facebook.com/l.php?u=secret",
      now,
    });
    expect(touch).toEqual({
      source: "Facebook",
      medium: "paid",
      campaign: "launch",
      content: "ad1",
      fbclid: "abc123",
      referrer: "https://l.facebook.com/l.php",
      landing: "/try/interview-score",
      at: now.toISOString(),
    });
  });

  it("ignores internal referrers and returns null for a plain visit", () => {
    expect(touchFromLocation({ href: "https://zaricoach.com/pricing", referrer: "https://zaricoach.com/", now })).toBeNull();
    expect(touchFromLocation({ href: "https://app.zaricoach.com/x", referrer: "https://www.zaricoach.com/a", now })).toBeNull();
  });

  it("keeps the internal from param as a slug", () => {
    const touch = touchFromLocation({ href: "https://zaricoach.com/signup?from=Try-Interview-Score<script>", now });
    expect(touch?.from).toBe("try-interview-scorescript");
  });
});

describe("parse / serialize", () => {
  it("round-trips a cookie value", () => {
    const attr: Attribution = { first: { source: "facebook", at: now.toISOString() }, last: { source: "google", from: "try-resume-rewrite" } };
    const encoded = serializeAttribution(attr)!;
    expect(parseAttributionCookie(encoded)).toEqual(attr);
  });

  it("returns null for garbage, wrong shapes and oversized input", () => {
    expect(parseAttributionCookie(undefined)).toBeNull();
    expect(parseAttributionCookie("not json")).toBeNull();
    expect(parseAttributionCookie("%E0%A4%A")).toBeNull();
    expect(parseAttributionCookie(encodeURIComponent("[1,2]"))).toBeNull();
    expect(parseAttributionCookie(encodeURIComponent(JSON.stringify({ first: "x" })))).toBeNull();
    expect(parseAttributionCookie("x".repeat(9000))).toBeNull();
  });

  it("drops unknown keys, strips control characters and caps lengths", () => {
    const raw = encodeURIComponent(JSON.stringify({ first: { source: "a\u0000b<x>", evil: "1", campaign: "c".repeat(500) }, last: {} }));
    const parsed = parseAttributionCookie(raw)!;
    expect(parsed.first).toEqual({ source: "abx", campaign: "c".repeat(150) });
    expect(parsed.last).toEqual(parsed.first); // empty last falls back to first
  });

  it("stays under the cookie size cap by dropping low-value fields", () => {
    const big = { source: "s".repeat(100), medium: "m".repeat(100), campaign: "c".repeat(150), content: "x".repeat(150), fbclid: "f".repeat(255), landing: `/${"l".repeat(199)}`, referrer: `https://${"r".repeat(190)}`, from: "f".repeat(60), at: now.toISOString() };
    const encoded = serializeAttribution({ first: big, last: { ...big, source: "other" } })!;
    expect(encoded.length).toBeLessThanOrEqual(ATTRIBUTION_MAX_COOKIE_BYTES);
    const parsed = parseAttributionCookie(encoded)!;
    expect(parsed.first.source).toBe(big.source);
    expect(parsed.last.source).toBe("other");
    expect(parsed.first.referrer).toBeUndefined();
  });

  it("reads the cookie out of a Cookie header", () => {
    const value = serializeAttribution({ first: { source: "tiktok" }, last: { source: "tiktok" } });
    expect(readAttributionFromCookieHeader(`a=1; zari_attr=${value}; b=2`)?.first.source).toBe("tiktok");
    expect(readAttributionFromCookieHeader("a=1")).toBeNull();
  });
});

describe("mergeAttribution", () => {
  const first: Attribution = { first: { source: "facebook", campaign: "launch" }, last: { source: "facebook", campaign: "launch" } };

  it("sets first and last on the first touch", () => {
    expect(mergeAttribution(null, { source: "google" })).toEqual({ first: { source: "google" }, last: { source: "google" } });
  });

  it("keeps first touch and replaces last on a new campaign", () => {
    expect(mergeAttribution(first, { source: "newsletter" })).toEqual({ first: first.first, last: { source: "newsletter" } });
  });

  it("annotates last with an internal from param without losing the campaign", () => {
    expect(mergeAttribution(first, { from: "try-interview-score", landing: "/signup" })).toEqual({
      first: first.first,
      last: { source: "facebook", campaign: "launch", from: "try-interview-score" },
    });
  });

  it("returns the same object when nothing changes", () => {
    expect(mergeAttribution(first, null)).toBe(first);
  });
});

describe("source keys", () => {
  it("prefers utm_source, then fbclid, then from, then referrer domain, then direct", () => {
    expect(deriveSourceKey({ source: "Facebook", fbclid: "x", from: "try-a" })).toBe("facebook");
    expect(deriveSourceKey({ fbclid: "x", from: "try-a" })).toBe("facebook");
    expect(deriveSourceKey({ from: "Try-A", referrer: "https://google.com/" })).toBe("try-a");
    expect(deriveSourceKey({ referrer: "https://www.google.com/search" })).toBe("google.com");
    expect(deriveSourceKey({ referrer: "news.ycombinator.com" })).toBe("news.ycombinator.com");
    expect(deriveSourceKey({ referrer: "https://app.zaricoach.com/x" })).toBe("direct");
    expect(deriveSourceKey(null)).toBe("direct");
  });

  it("uses the first touch for the user source, falling back to last", () => {
    expect(attributionSourceKey({ first: { source: "facebook" }, last: { source: "google" } })).toBe("facebook");
    expect(attributionSourceKey({ first: { landing: "/" }, last: { from: "try-resume-rewrite" } })).toBe("try-resume-rewrite");
  });

  it("flattens attribution into Stripe metadata", () => {
    const meta = attributionToStripeMetadata({ first: { source: "facebook", fbclid: "abc" }, last: { source: "google", from: "try-a" } });
    expect(meta).toEqual({ attr_source: "facebook", attr_first_source: "facebook", attr_first_fbclid: "1", attr_last_source: "google", attr_last_from: "try-a" });
    expect(attributionToStripeMetadata(null)).toEqual({});
    expect(attributionToStripeMetadata(null, "direct")).toEqual({ attr_source: "direct" });
  });
});
