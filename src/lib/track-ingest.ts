/**
 * Server-side validation for /api/track batches (pure, unit-tested).
 * Everything from the browser is untrusted: ids must be UUIDs, strings are
 * capped, unknown event types and nested data are dropped.
 */

import {
  CLIENT_EVENT_TYPES,
  cleanTrackString,
  isUuid,
  pathOf,
  sanitizeEventData,
} from "@/lib/visitor-analytics";

export type ParsedUA = { browser: string; os: string; device: string };

const BOT_RE = /bot|crawl|spider|scraper|slurp|facebookexternalhit|facebookcatalog|meta-externalagent|fetch\/|python-|curl\/|wget|httpclient|scan|bytespider|headless|lighthouse|pagespeed|preview/i;

export function parseUA(ua: string): ParsedUA {
  if (!ua) return { browser: "Other", os: "Other", device: "desktop" };

  let device = "desktop";
  if (BOT_RE.test(ua)) device = "bot";
  else if (/ipad|tablet|kindle|silk|playbook/i.test(ua)) device = "tablet";
  else if (/mobile|android|iphone|ipod|blackberry|opera mini|iemobile|wpdesktop/i.test(ua)) device = "mobile";

  let os = "Other";
  if (/windows/i.test(ua)) os = "Windows";
  else if (/iphone|ipad|ipod/i.test(ua)) os = "iOS";
  else if (/android/i.test(ua)) os = "Android";
  else if (/cros/i.test(ua)) os = "ChromeOS";
  else if (/mac os x/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  let browser = "Other";
  // In-app browsers first: most Meta ad clicks open inside the Facebook / Instagram app.
  if (/Instagram/i.test(ua)) browser = "Instagram app";
  else if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) browser = "Facebook app";
  else if (/CriOS\//i.test(ua)) browser = "Chrome";
  else if (/FxiOS\//i.test(ua)) browser = "Firefox";
  else if (/EdgiOS\//i.test(ua)) browser = "Edge";
  else if (/OPiOS\//i.test(ua)) browser = "Opera";
  else if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\/|opera/i.test(ua)) browser = "Opera";
  else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";
  else if (/chrome\/\d/i.test(ua) && !/chromium/i.test(ua)) browser = "Chrome";
  else if (/firefox\//i.test(ua)) browser = "Firefox";
  else if (/safari\//i.test(ua) && !/chrome/i.test(ua)) browser = "Safari";
  else if (/msie|trident/i.test(ua)) browser = "IE";

  return { browser, os, device };
}

export type SessionInput = {
  landingPage: string | null;
  landingPath: string;
  landingPageTitle: string | null;
  referrer: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  hasFbclid: boolean;
  placement: string | null;
  siteSource: string | null;
  language: string | null;
  screenWidth: number | null;
  screenHeight: number | null;
  viewportWidth: number | null;
  viewportHeight: number | null;
  isReturning: boolean | null;
  webdriver: boolean;
};

export type PageViewInput = { id: string; page: string; path: string; referrer: string | null; title: string | null; createdAt: Date };
export type PageEndInput = {
  id: string;
  activeMs: number;
  maxScroll: number;
  duration: number;
  ttfbMs?: number;
  lcpMs?: number;
  cls?: number;
  inpMs?: number;
};
export type EventInput = { type: string; page: string; pageViewId: string | null; data: Record<string, string | number | boolean> | null; createdAt: Date };

export type TrackBatch = {
  sid: string;
  vid: string;
  session: SessionInput | null;
  pageViews: PageViewInput[];
  pageEnds: PageEndInput[];
  events: EventInput[];
};

function str(value: unknown, max: number): string | null {
  return typeof value === "string" ? cleanTrackString(value, max) : null;
}

function int(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.max(min, Math.min(max, n)));
}

/** Client timestamps are kept only when plausible (last 24 h, at most 5 min ahead). */
export function clampTime(value: unknown, now: Date): Date {
  const t = typeof value === "number" ? value : NaN;
  if (!Number.isFinite(t) || t < now.getTime() - 86_400_000 || t > now.getTime() + 300_000) return now;
  return new Date(t);
}

export function parseTrackBatch(body: unknown, now: Date = new Date()): TrackBatch | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!isUuid(b.sid)) return null;
  const vid = str(b.vid, 64);
  if (!vid) return null;

  let session: SessionInput | null = null;
  if (b.s && typeof b.s === "object") {
    const s = b.s as Record<string, unknown>;
    const landingPage = str(s.lp, 2000);
    session = {
      landingPage,
      landingPath: pathOf(landingPage),
      landingPageTitle: str(s.lt, 300),
      referrer: str(s.ref, 2000),
      utmSource: str(s.us, 200),
      utmMedium: str(s.um, 200),
      utmCampaign: str(s.uc, 200),
      utmContent: str(s.ux, 200),
      utmTerm: str(s.ut, 200),
      hasFbclid: s.fb === true,
      placement: str(s.pl, 100),
      siteSource: str(s.ss, 20),
      language: str(s.lang, 20),
      screenWidth: int(s.sw, 0, 20000),
      screenHeight: int(s.sh, 0, 20000),
      viewportWidth: int(s.vw, 0, 20000),
      viewportHeight: int(s.vh, 0, 20000),
      isReturning: typeof s.ret === "boolean" ? s.ret : null,
      webdriver: s.wd === true,
    };
  }

  const pageViews: PageViewInput[] = [];
  for (const raw of Array.isArray(b.pvs) ? b.pvs.slice(0, 20) : []) {
    if (!raw || typeof raw !== "object") continue;
    const pv = raw as Record<string, unknown>;
    if (!isUuid(pv.id)) continue;
    const page = str(pv.page, 2000) || "/";
    pageViews.push({ id: pv.id, page, path: pathOf(page), referrer: str(pv.ref, 2000), title: str(pv.title, 300), createdAt: clampTime(pv.t, now) });
  }

  const pageEnds: PageEndInput[] = [];
  for (const raw of Array.isArray(b.ends) ? b.ends.slice(0, 20) : []) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    if (!isUuid(e.id)) continue;
    const end: PageEndInput = {
      id: e.id,
      activeMs: int(e.a, 0, 86_400_000) ?? 0,
      maxScroll: int(e.s, 0, 100) ?? 0,
      duration: int(e.dur, 0, 86_400) ?? 0,
    };
    const ttfb = int(e.ttfb, 0, 120_000);
    const lcp = int(e.lcp, 0, 120_000);
    const inp = int(e.inp, 0, 120_000);
    const cls = typeof e.cls === "number" && Number.isFinite(e.cls) ? Math.max(0, Math.min(50, e.cls)) : null;
    if (ttfb !== null) end.ttfbMs = ttfb;
    if (lcp !== null) end.lcpMs = lcp;
    if (inp !== null) end.inpMs = inp;
    if (cls !== null) end.cls = cls;
    pageEnds.push(end);
  }

  const events: EventInput[] = [];
  for (const raw of Array.isArray(b.ev) ? b.ev.slice(0, 100) : []) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    const type = typeof e.type === "string" ? e.type : "";
    if (!CLIENT_EVENT_TYPES.has(type)) continue;
    events.push({
      type,
      page: pathOf(str(e.path, 2000)),
      pageViewId: isUuid(e.pv) ? e.pv : null,
      data: sanitizeEventData(e.d),
      createdAt: clampTime(e.t, now),
    });
  }

  return { sid: b.sid, vid, session, pageViews, pageEnds, events };
}
