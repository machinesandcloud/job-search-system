// Deterministic sample data for ?demo=1 (non-production only): screenshots and
// layout checks without a database. Runs through the same aggregation as real data.

import type { Prisma } from "@prisma/client";
import {
  buildLandingBreakdown,
  type EventGroupRow,
  type FrictionGroup,
  type FrictionRecent,
  type LandingBreakdown,
  type SessionRow,
  type SlowPage,
  type UserRow,
} from "@/lib/ads-report";

function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const ADS: Array<{ campaign: string; content: string; landing: string; weight: number; quality: number }> = [
  { campaign: "zari_test1", content: "interview_hook_v1", landing: "/try/interview-score", weight: 30, quality: 1.15 },
  { campaign: "zari_test1", content: "interview_ugc_v2", landing: "/try/interview-score", weight: 22, quality: 0.8 },
  { campaign: "zari_test1", content: "resume_before_after", landing: "/try/resume-rewrite", weight: 24, quality: 1.0 },
  { campaign: "zari_test1", content: "linkedin_recruiter_pov", landing: "/try/linkedin-headline", weight: 14, quality: 0.65 },
  { campaign: "zari_retarget", content: "pricing_monthly", landing: "/try/resume-rewrite", weight: 10, quality: 1.4 },
];

function uuidFrom(r: () => number) {
  const h = () => Math.floor(r() * 16).toString(16);
  const s = (n: number) => Array.from({ length: n }, h).join("");
  return `${s(8)}-${s(4)}-4${s(3)}-a${s(3)}-${s(12)}`;
}

export function demoSessionData(now: Date = new Date(), days = 7): { sessions: SessionRow[]; users: UserRow[] } {
  const r = rng(42);
  const sessions: SessionRow[] = [];
  const users: UserRow[] = [];
  const total = 1400;
  const weightSum = ADS.reduce((a, b) => a + b.weight, 0);
  for (let i = 0; i < total; i++) {
    let pick = r() * weightSum;
    const ad = ADS.find((a) => (pick -= a.weight) <= 0) ?? ADS[0];
    const q = ad.quality;
    const device = r() < 0.82 ? "mobile" : r() < 0.85 ? "desktop" : "tablet";
    const firstSeenAt = new Date(now.getTime() - r() * days * 86_400_000);
    const engaged = r() < 0.58 * q;
    const focused = engaged && r() < 0.62 * q;
    const typed = focused && r() < (device === "mobile" ? 0.55 : 0.75) * q;
    const submitted = typed && r() < 0.8;
    const errored = submitted && r() < 0.07;
    const result = submitted && !errored;
    const signupCta = result && r() < 0.38 * q;
    const lead = result && !signupCta && r() < 0.2;
    const signup = signupCta && r() < 0.55;
    const pages = engaged ? 1 + Math.floor(r() * (signupCta ? 4 : 2)) : 1;
    const activeMs = engaged ? Math.round(10_000 + r() * 150_000 * q) : Math.round(r() * 9000);
    const maxScroll = engaged ? Math.min(100, Math.round(25 + r() * 80)) : Math.round(r() * 40);
    const id = uuidFrom(r);
    let userId: string | null = null;
    if (signup) {
      userId = uuidFrom(r);
      const createdAt = new Date(firstSeenAt.getTime() + 120_000 + r() * 600_000);
      const activated = r() < 0.7;
      const checkout = activated && r() < 0.32 * q;
      const paid = checkout && r() < 0.6;
      users.push({
        userId,
        createdAt,
        activatedAt: activated ? new Date(createdAt.getTime() + 300_000) : null,
        checkoutAt: checkout ? new Date(createdAt.getTime() + 900_000) : null,
        paidAt: paid ? new Date(createdAt.getTime() + 1_000_000) : null,
        revenueCents: paid ? (r() < 0.7 ? 2900 : 5900) : 0,
      });
    }
    sessions.push({
      id,
      visitorId: r() < 0.08 && sessions.length > 0 ? sessions[Math.floor(r() * sessions.length)].visitorId : uuidFrom(r),
      userId,
      utmSource: "facebook",
      utmCampaign: ad.campaign,
      utmContent: ad.content,
      hasFbclid: true,
      siteSource: r() < 0.6 ? "fb" : "ig",
      placement: r() < 0.5 ? "Facebook_Mobile_Feed" : "Instagram_Stories",
      device,
      landingPath: ad.landing,
      firstSeenAt,
      pages,
      activeMs,
      hasActive: true,
      maxScroll,
      durationS: Math.round(activeMs / 800),
      exitPath: signup ? "/onboarding/plan" : signupCta ? "/signup" : ad.landing,
      scroll50: maxScroll >= 50,
      formStarted: focused,
      focused,
      typed,
      submitted,
      result,
      tryError: errored,
      signupCta,
      lead,
      signupClient: signup,
      checkoutClick: false,
      friction: r() < 0.05 ? 1 : 0,
    });
  }
  return { sessions, users };
}

export function demoLandingBreakdown(path: string, landed: number): LandingBreakdown {
  const r = rng(path.length * 7919);
  const n = Math.max(1, landed);
  const s = (share: number) => Math.round(n * share * (0.9 + r() * 0.2));
  const tool = path.split("/").pop() || "interview-score";
  const mainField = tool === "interview-score" ? "answer" : tool === "resume-rewrite" ? "bullet" : "headline";
  const events: EventGroupRow[] = [
    { type: "section_view", k: "hero", v: null, n: s(0.98), sessions: s(0.98) },
    { type: "section_view", k: "hero-copy", v: null, n: s(0.95), sessions: s(0.95) },
    { type: "section_view", k: "tool", v: null, n: s(0.71), sessions: s(0.71) },
    { type: "section_view", k: "result", v: null, n: s(0.2), sessions: s(0.2) },
    { type: "section_view", k: "unlock", v: null, n: s(0.18), sessions: s(0.18) },
    { type: "section_view", k: "email-result", v: null, n: s(0.15), sessions: s(0.15) },
    { type: "section_view", k: "pricing", v: null, n: s(0.33), sessions: s(0.33) },
    { type: "section_view", k: "plan-search", v: null, n: s(0.29), sessions: s(0.29) },
    { type: "section_view", k: "plan-growth", v: null, n: s(0.24), sessions: s(0.24) },
    { type: "section_view", k: "footer", v: null, n: s(0.17), sessions: s(0.17) },
    { type: "click", k: "try-submit", v: "true", n: s(0.3), sessions: s(0.24) },
    { type: "click", k: "try-signup-result", v: "true", n: s(0.08), sessions: s(0.08) },
    { type: "click", k: "try-signup-pricing", v: "true", n: s(0.03), sessions: s(0.03) },
    { type: "click", k: "try-header-signin", v: "true", n: s(0.02), sessions: s(0.02) },
    { type: "click", k: "try-email-submit", v: "true", n: s(0.035), sessions: s(0.03) },
    { type: "click", k: "try-copy-result", v: "true", n: s(0.05), sessions: s(0.04) },
    { type: "click", k: "try-header-logo", v: "true", n: s(0.012), sessions: s(0.012) },
    { type: "field_focus", k: `try.${mainField}`, v: null, n: s(0.4), sessions: s(0.36) },
    { type: "field_input", k: `try.${mainField}`, v: null, n: s(0.25), sessions: s(0.25) },
    ...(tool === "interview-score" ? [{ type: "field_focus", k: "try.question", v: null, n: s(0.22), sessions: s(0.2) }, { type: "field_input", k: "try.question", v: null, n: s(0.12), sessions: s(0.12) }] : []),
    ...(tool === "linkedin-headline" ? [{ type: "field_focus", k: "try.about", v: null, n: s(0.12), sessions: s(0.12) }, { type: "field_input", k: "try.about", v: null, n: s(0.07), sessions: s(0.07) }] : []),
    { type: "field_focus", k: "try-email.email", v: null, n: s(0.06), sessions: s(0.06) },
    { type: "field_input", k: "try-email.email", v: null, n: s(0.045), sessions: s(0.045) },
    { type: "try_submit", k: tool, v: "1-49", n: s(0.05), sessions: s(0.05) },
    { type: "try_submit", k: tool, v: "50-149", n: s(0.07), sessions: s(0.07) },
    { type: "try_submit", k: tool, v: "150-399", n: s(0.08), sessions: s(0.08) },
    { type: "try_submit", k: tool, v: "400-999", n: s(0.03), sessions: s(0.03) },
    { type: "try_result", k: tool, v: tool === "interview-score" ? "4-5" : "ok", n: s(0.07), sessions: s(0.07) },
    ...(tool === "interview-score"
      ? [
          { type: "try_result", k: tool, v: "6-7", n: s(0.09), sessions: s(0.09) },
          { type: "try_result", k: tool, v: "0-3", n: s(0.02), sessions: s(0.02) },
          { type: "try_result", k: tool, v: "8-10", n: s(0.02), sessions: s(0.02) },
        ]
      : []),
    { type: "try_error", k: "fallback", v: null, n: s(0.012), sessions: s(0.011) },
    { type: "try_error", k: "rate_limit", v: null, n: s(0.006), sessions: s(0.005) },
    { type: "try_error", k: "validation", v: null, n: s(0.01), sessions: s(0.01) },
    { type: "field_error", k: "try-email.email", v: "invalid", n: s(0.004), sessions: s(0.004) },
    { type: "rage_click", k: "[data-track=try-submit]", v: null, n: s(0.006), sessions: s(0.005) },
    { type: "dead_click", k: "[section=plan-growth] > div > h3", v: null, n: s(0.01), sessions: s(0.009) },
  ];
  const scroll = [
    { bucket: "0-24", n: s(0.36) },
    { bucket: "25-49", n: s(0.24) },
    { bucket: "50-74", n: s(0.16) },
    { bucket: "75-99", n: s(0.1) },
    { bucket: "100", n: s(0.14) },
  ];
  const vitals = [
    { device: "mobile", n: s(0.8), lcp: 2900 + Math.round(r() * 300), inp: 180, cls: 0.04, ttfb: 620 },
    { device: "desktop", n: s(0.17), lcp: 1600, inp: 90, cls: 0.01, ttfb: 410 },
    { device: "tablet", n: s(0.03), lcp: 2200, inp: 120, cls: 0.02, ttfb: 500 },
  ];
  return buildLandingBreakdown(n, events, scroll, vitals);
}

export function demoFriction(now: Date = new Date()) {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  const groups: FrictionGroup[] = [
    { type: "dead_click", page: "/try/interview-score", k: "[section=plan-growth] > div > h3", n: 41, sessions: 33, lastAt: ago(12) },
    { type: "try_error", page: "/try/resume-rewrite", k: "validation", n: 27, sessions: 25, lastAt: ago(30) },
    { type: "signup_error", page: "/signup", k: "password · too_short", n: 22, sessions: 19, lastAt: ago(8) },
    { type: "rage_click", page: "/try/interview-score", k: "[data-track=try-submit]", n: 14, sessions: 11, lastAt: ago(55) },
    { type: "try_error", page: "/try/interview-score", k: "fallback", n: 11, sessions: 10, lastAt: ago(140) },
    { type: "signup_error", page: "/signup", k: "email · invalid", n: 9, sessions: 9, lastAt: ago(64) },
    { type: "js_error", page: "/dashboard", k: "Cannot read properties of undefined (reading 'score')", n: 6, sessions: 4, lastAt: ago(220) },
    { type: "try_error", page: "/try/linkedin-headline", k: "rate_limit", n: 5, sessions: 3, lastAt: ago(300) },
    { type: "checkout_error", page: "/pricing", k: "signed_out", n: 3, sessions: 3, lastAt: ago(400) },
    { type: "field_error", page: "/try/resume-rewrite", k: "try-email.email · invalid", n: 3, sessions: 3, lastAt: ago(510) },
  ];
  const recent: FrictionRecent[] = groups.slice(0, 8).map((g, i) => ({
    id: `demo-${i}`,
    type: g.type,
    page: g.page,
    k: g.k.split(" · ")[0],
    createdAt: g.lastAt,
    sessionId: "00000000-0000-4000-a000-000000000000",
  }));
  const slow: SlowPage[] = [
    { path: "/try/interview-score", device: "mobile", n: 640, lcp: 3120, inp: 180, cls: 0.04, ttfb: 640 },
    { path: "/try/resume-rewrite", device: "mobile", n: 410, lcp: 2780, inp: 150, cls: 0.03, ttfb: 590 },
    { path: "/pricing", device: "mobile", n: 120, lcp: 2400, inp: 240, cls: 0.12, ttfb: 700 },
    { path: "/signup", device: "mobile", n: 150, lcp: 1900, inp: 110, cls: 0.01, ttfb: 520 },
    { path: "/try/interview-score", device: "desktop", n: 96, lcp: 1500, inp: 70, cls: 0.01, ttfb: 380 },
  ];
  return { groups, recent, slow };
}

type DemoVisitorSession = Prisma.VisitorSessionGetPayload<{ include: { pageViews: true; events: true } }>;

/** One realistic Meta-ad session (interview-score lander → signup) for the session detail screenshot. */
export function demoVisitorSession(id: string, now: Date = new Date()): DemoVisitorSession {
  const t0 = new Date(now.getTime() - 40 * 60_000);
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  const pv1 = "11111111-1111-4111-a111-111111111111";
  const pv2 = "22222222-2222-4222-a222-222222222222";
  const pv3 = "33333333-3333-4333-a333-333333333333";
  let n = 0;
  const ev = (pageViewId: string, page: string, s: number, type: string, data: Record<string, string | number | boolean>) => ({
    id: `00000000-0000-4000-b000-${String(++n).padStart(12, "0")}`, sessionId: id, pageViewId, type, page, data, createdAt: at(s),
  });
  const landing = "/try/interview-score";
  return {
    id,
    visitorId: "5f0c2a9e-demo-visitor",
    userId: "9b1f3c2d-0000-4000-a000-00000000demo",
    ipAddress: null,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0]",
    browser: "Facebook app",
    os: "iOS",
    device: "mobile",
    country: "US",
    city: "Atlanta",
    region: "GA",
    timezone: "America/New_York",
    referrer: "https://m.facebook.com/",
    landingPage: `${landing}?utm_source=facebook&utm_medium=paid&utm_campaign=zari_test1&utm_content=interview_hook_v1&fbclid=IwAR…`,
    landingPath: landing,
    landingPageTitle: "Score one interview answer free",
    utmSource: "facebook",
    utmMedium: "paid",
    utmCampaign: "zari_test1",
    utmContent: "interview_hook_v1",
    utmTerm: "Facebook_Mobile_Feed",
    hasFbclid: true,
    placement: "Facebook_Mobile_Feed",
    siteSource: "fb",
    language: "en-US",
    screenWidth: 390,
    screenHeight: 844,
    viewportWidth: 390,
    viewportHeight: 664,
    isReturning: false,
    firstSeenAt: t0,
    lastSeenAt: at(260),
    pageViews: [
      { id: pv1, sessionId: id, page: landing, path: landing, title: "Score one interview answer free", referrer: "https://m.facebook.com/", duration: 171, activeMs: 142_000, maxScroll: 64, ttfbMs: 540, lcpMs: 2380, cls: 0.02, inpMs: 120, createdAt: at(0) },
      { id: pv2, sessionId: id, page: "/signup?from=try-interview-score", path: "/signup", title: "Create your account", referrer: null, duration: 58, activeMs: 51_000, maxScroll: 100, ttfbMs: null, lcpMs: null, cls: null, inpMs: null, createdAt: at(172) },
      { id: pv3, sessionId: id, page: "/onboarding/plan", path: "/onboarding/plan", title: "Choose your plan", referrer: null, duration: 30, activeMs: 24_000, maxScroll: 40, ttfbMs: null, lcpMs: null, cls: null, inpMs: null, createdAt: at(231) },
    ],
    events: [
      ev(pv1, landing, 1, "section_view", { k: "hero" }),
      ev(pv1, landing, 2, "section_view", { k: "tool" }),
      ev(pv1, landing, 9, "try_question", { k: "2" }),
      ev(pv1, landing, 11, "field_focus", { k: "try.answer" }),
      ev(pv1, landing, 14, "field_input", { k: "try.answer" }),
      ev(pv1, landing, 15, "scroll", { k: "25", depth: 25 }),
      ev(pv1, landing, 96, "click", { k: "try-submit", el: "button", sec: "tool", tracked: true }),
      ev(pv1, landing, 96, "try_submit", { k: "interview-score", v: "150-399" }),
      ev(pv1, landing, 104, "try_result", { k: "interview-score", v: "6-7" }),
      ev(pv1, landing, 105, "section_view", { k: "result" }),
      ev(pv1, landing, 118, "scroll", { k: "50", depth: 50 }),
      ev(pv1, landing, 121, "section_view", { k: "unlock" }),
      ev(pv1, landing, 140, "dead_click", { k: "[section=unlock] > p", sec: "unlock" }),
      ev(pv1, landing, 170, "click", { k: "try-signup-result", el: "a", href: "/signup", sec: "unlock", tracked: true }),
      ev(pv2, "/signup", 175, "field_focus", { k: "signup.email" }),
      ev(pv2, "/signup", 176, "field_input", { k: "signup.email" }),
      ev(pv2, "/signup", 190, "signup_step", { k: "email_done" }),
      ev(pv2, "/signup", 205, "signup_error", { k: "password", v: "too_short" }),
      ev(pv2, "/signup", 226, "signup_submit", { k: "email" }),
      ev(pv2, "/signup", 229, "signup_success", { k: "email" }),
      ev(pv3, "/onboarding/plan", 240, "section_view", { k: "plan-search" }),
    ],
  };
}
