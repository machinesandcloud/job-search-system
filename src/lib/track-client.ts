/**
 * Browser side of first-party visitor analytics.
 *
 * One tiny module, no dependencies beyond the pure helpers. Everything is
 * passive: listeners are passive/capture, nothing renders, nothing blocks.
 * Hits are queued and sent in batches (every 5 s while there is activity, and
 * on tab hide / page hide), so a typical page view costs one or two requests.
 *
 * Privacy: Do Not Track / Global Privacy Control turn tracking off entirely.
 * Field values are never read: forms report field names, counts and buckets.
 */

import {
  ActiveTimer,
  ClsAccumulator,
  RageClickDetector,
  campaignKey,
  describeSelector,
  maskPii,
  newMilestones,
  parseCampaignParams,
  parseStoredSession,
  SESSION_IDLE_MS,
  pathOf,
  resolveSession,
  scrollPercent,
} from "@/lib/visitor-analytics";

const VID_KEY = "_zvid";
const SESS_KEY = "_zsess";
export const VISITOR_COOKIE = "zari_vid";
const FLUSH_MS = 5000;
const MAX_BATCH = 40;

type Data = Record<string, string | number | boolean | null | undefined>;
type QueuedEvent = { t: number; type: string; pv: string | null; path: string; d?: Data };
type PvStart = { id: string; page: string; path: string; ref: string | null; t: number; title?: string };
type PvEnd = { id: string; a: number; s: number; dur: number; ttfb?: number; lcp?: number; cls?: number; inp?: number };

type PageState = {
  id: string;
  page: string;
  path: string;
  start: number;
  first: boolean;
  timer: ActiveTimer;
  maxScroll: number;
  milestones: Set<number>;
  once: Set<string>;
  errors: number;
};

let enabled = false;
let started = false;
let vid = "";
let sid = "";
let sessionPayload: Record<string, unknown> | null = null;
let page: PageState | null = null;
const queue: QueuedEvent[] = [];
const pvStarts: PvStart[] = [];
const pvEnds = new Map<string, PvEnd>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lastStoreWrite = 0;
let lastHit = 0;
let lastMutation = 0;
let sectionObserver: IntersectionObserver | null = null;
const observed = new WeakSet<Element>();
const vitals = { ttfb: undefined as number | undefined, lcp: undefined as number | undefined, lcpFinal: false, cls: new ClsAccumulator(), inp: new Map<number, number>() };

function uuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    // RFC4122-shaped fallback for very old browsers.
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
}

function lsGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }

function privacyOptOut(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const win = window as Window & { doNotTrack?: string };
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || win.doNotTrack === "1" || nav.msDoNotTrack === "1";
}

function untrackedPath(path: string) {
  return path.startsWith("/coach-admin") || path.startsWith("/admin");
}

function saveSession(now: number, ck?: string | null) {
  const stored = parseStoredSession(lsGet(SESS_KEY));
  const same = stored?.id === sid;
  lsSet(SESS_KEY, JSON.stringify({
    id: sid,
    last: now,
    ck: ck !== undefined ? ck : same ? stored?.ck ?? null : null,
    ok: sessionPayload === null || (same && stored?.ok === true),
  }));
  lastStoreWrite = now;
}

/**
 * Keeps the 30-minute inactivity window rolling. Returns true when the session
 * had lapsed and a new one was started (the caller then starts a fresh page view).
 */
function touchSession(now: number): boolean {
  const lapsed = now - lastHit > SESSION_IDLE_MS;
  lastHit = now;
  if (lapsed) {
    beginSession(now, true);
    return true;
  }
  if (now - lastStoreWrite < 5000) return false;
  const stored = parseStoredSession(lsGet(SESS_KEY));
  if (stored && stored.id !== sid && resolveSession(stored, now, null) === "resume") {
    // Another tab started a newer session (e.g. a second ad click): follow it.
    sid = stored.id;
    sessionPayload = null;
  }
  saveSession(now);
  return false;
}

function beginSession(now: number, returning: boolean) {
  const href = window.location.href;
  const cp = parseCampaignParams(href);
  sid = uuid();
  const nav = navigator as Navigator & { webdriver?: boolean };
  sessionPayload = {
    lp: (window.location.pathname + window.location.search).slice(0, 2000),
    lt: document.title.slice(0, 300),
    ref: document.referrer || null,
    us: cp.source, um: cp.medium, uc: cp.campaign, ux: cp.content, ut: cp.term,
    fb: cp.hasFbclid, pl: cp.placement, ss: cp.siteSource,
    lang: navigator.language,
    sw: window.screen?.width, sh: window.screen?.height,
    vw: window.innerWidth, vh: window.innerHeight,
    ret: returning,
    wd: nav.webdriver === true,
  };
  saveSession(now, campaignKey(cp));
}

function schedule() {
  if (queue.length + pvStarts.length >= MAX_BATCH) {
    flush(false);
    return;
  }
  if (!flushTimer) flushTimer = setTimeout(() => flush(false), FLUSH_MS);
}

/** Records one event against the current page view. Safe to call anywhere, any time. */
export function track(type: string, data?: Data) {
  if (!enabled || !page) return;
  const now = Date.now();
  if (touchSession(now)) startPage(page.page);
  if (!page) return;
  queue.push({ t: now, type, pv: page.id, path: page.path, d: data });
  page.timer.activity(now);
  schedule();
}

function snapshotEnd(p: PageState, now: number) {
  const end: PvEnd = {
    id: p.id,
    a: Math.round(p.timer.total(now)),
    s: p.maxScroll,
    dur: Math.round((now - p.start) / 1000),
  };
  if (p.first) {
    if (vitals.ttfb !== undefined) end.ttfb = Math.round(vitals.ttfb);
    if (vitals.lcp !== undefined) end.lcp = Math.round(vitals.lcp);
    end.cls = Math.round(vitals.cls.value * 1000) / 1000;
    const inp = inpValue();
    if (inp !== undefined) end.inp = Math.round(inp);
  }
  pvEnds.set(p.id, end);
}

function inpValue(): number | undefined {
  const durations = [...vitals.inp.values()].sort((a, b) => b - a);
  if (durations.length === 0) return undefined;
  // web-vitals: worst interaction, ignoring one outlier per 50 interactions.
  return durations[Math.min(durations.length - 1, Math.floor(durations.length / 50))];
}

/** Sends everything queued. `unloading` uses sendBeacon (survives page close). */
export function flush(unloading: boolean) {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!enabled || !sid) return;
  if (queue.length === 0 && pvStarts.length === 0 && pvEnds.size === 0) return;
  for (const pv of pvStarts) if (!pv.title && page && pv.id === page.id) pv.title = document.title.slice(0, 300);
  const body = JSON.stringify({
    type: "v2",
    sid,
    vid,
    s: sessionPayload,
    pvs: pvStarts.splice(0),
    ends: [...pvEnds.values()],
    ev: queue.splice(0, 100),
  });
  pvEnds.clear();
  const payloadSid = sid;
  try {
    if (unloading && navigator.sendBeacon) {
      if (navigator.sendBeacon("/api/track", new Blob([body], { type: "application/json" }))) return;
    }
    void fetch("/api/track", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; skipped?: boolean } | null) => {
        if (d?.ok && !d.skipped && payloadSid === sid && sessionPayload) {
          sessionPayload = null;
          saveSession(Date.now());
        }
      })
      .catch(() => { /* best effort */ });
  } catch {
    /* best effort */
  }
  if (queue.length > 0) schedule();
}

function startPage(fullPage: string) {
  const now = Date.now();
  if (page) {
    snapshotEnd(page, now);
  }
  const path = pathOf(fullPage);
  if (untrackedPath(path)) {
    page = null;
    return;
  }
  touchSession(now);
  const first = !started;
  started = true;
  page = {
    id: uuid(),
    page: fullPage.slice(0, 2000),
    path,
    start: now,
    first,
    timer: new ActiveTimer(now, document.visibilityState === "visible"),
    maxScroll: 0,
    milestones: new Set(),
    once: new Set(),
    errors: 0,
  };
  pvStarts.push({ id: page.id, page: page.page, path, ref: first ? document.referrer || null : null, t: now });
  schedule();
  requestAnimationFrame(() => {
    checkScroll();
    scanSections();
  });
}

function once(key: string): boolean {
  if (!page || page.once.has(key)) return false;
  page.once.add(key);
  return true;
}

// ─── Listeners ───────────────────────────────────────────────────────────────

function checkScroll() {
  if (!page) return;
  const root = document.documentElement;
  const pct = scrollPercent(window.scrollY ?? root.scrollTop, window.innerHeight, root.scrollHeight);
  if (pct > page.maxScroll) page.maxScroll = pct;
  for (const m of newMilestones(pct, page.milestones)) track("scroll", { k: String(m), depth: m });
}

let scrollRaf = 0;
function onScroll() {
  if (page) page.timer.activity(Date.now());
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    checkScroll();
  });
}

let lastMove = 0;
function onActivity(e: Event) {
  const now = Date.now();
  if (e.type === "mousemove") {
    if (now - lastMove < 1000) return;
    lastMove = now;
  }
  if (e.type === "pointerdown" || e.type === "keydown") vitals.lcpFinal = true;
  page?.timer.activity(now);
}

function onVisibility() {
  const now = Date.now();
  const visible = document.visibilityState === "visible";
  page?.timer.setVisible(visible, now);
  if (!visible) {
    if (page) snapshotEnd(page, now);
    flush(true);
  }
}

function onPageHide() {
  if (page) snapshotEnd(page, Date.now());
  flush(true);
}

const INTERACTIVE =
  "a,button,input,textarea,select,label,summary,option,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[contenteditable=true],[contenteditable=''],[onclick],[data-track]";
const FIELD_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "OPTION", "LABEL"]);
const rage = new RageClickDetector();

function sectionOf(el: Element | null): string | undefined {
  return el?.closest?.("[data-track-section]")?.getAttribute("data-track-section") || undefined;
}

function selectorFor(el: Element): string {
  const chain: Array<{ tag: string; id?: string | null; track?: string | null; section?: string | null; nth?: number }> = [];
  let node: Element | null = el;
  for (let depth = 0; node && depth < 8 && node !== document.body; depth++) {
    let nth = 1;
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.tagName === node.tagName) nth++;
    chain.push({ tag: node.tagName, id: node.id || null, track: node.getAttribute("data-track"), section: node.getAttribute("data-track-section"), nth });
    node = node.parentElement;
  }
  return describeSelector(chain) || el.tagName.toLowerCase();
}

function labelOf(el: Element): string {
  const explicit = el.getAttribute("data-track") || el.getAttribute("aria-label") || el.getAttribute("title");
  if (explicit) return maskPii(explicit).slice(0, 80);
  const text = ((el as HTMLElement).innerText || el.textContent || "").trim().replace(/\s+/g, " ");
  return maskPii(text).slice(0, 60) || el.tagName.toLowerCase();
}

function onClick(e: MouseEvent) {
  if (!page) return;
  const now = Date.now();
  const path = (e.composedPath ? e.composedPath() : [e.target]) as EventTarget[];
  const target = path.find((n): n is Element => n instanceof Element) ?? null;
  if (!target) return;
  const interactive = target.closest(INTERACTIVE);
  const sec = sectionOf(target);

  const burst = rage.click(now, e.clientX, e.clientY);
  if (burst) track("rage_click", { k: selectorFor(interactive || target), n: burst, sec });

  if (interactive) {
    if (FIELD_TAGS.has(interactive.tagName)) return;
    const tracked = interactive.closest("[data-track]");
    const href = (interactive as HTMLAnchorElement).href;
    let dest: string | undefined;
    if (href) {
      try {
        const u = new URL(href);
        dest = u.origin === window.location.origin ? u.pathname : u.host;
      } catch { /* ignore */ }
    }
    track("click", {
      k: tracked ? tracked.getAttribute("data-track") || "" : labelOf(interactive),
      el: interactive.tagName.toLowerCase(),
      href: dest,
      sec,
      tracked: Boolean(tracked),
    });
    return;
  }

  // Dead click: nothing interactive here, and nothing happens within 700 ms.
  if (target === document.body || target === document.documentElement) return;
  if ((target.textContent || "").trim().length > 60) return; // reading taps on text blocks
  if (`${window.getSelection?.() ?? ""}`.length > 0) return;
  const url = window.location.href;
  const pvId = page.id;
  const k = selectorFor(target);
  setTimeout(() => {
    if (lastMutation < now && window.location.href === url && page?.id === pvId) track("dead_click", { k, sec });
  }, 700);
}

function fieldKey(el: Element): string | null {
  if (!FIELD_TAGS.has(el.tagName) || el.tagName === "LABEL" || el.tagName === "OPTION") return null;
  if ((el as HTMLInputElement).type === "hidden") return null;
  const form = el.closest("[data-track-form]")?.getAttribute("data-track-form") || el.closest("form")?.id || "page";
  const field = el.getAttribute("data-track-field") || el.getAttribute("name") || el.id || (el as HTMLInputElement).type || el.tagName.toLowerCase();
  return `${form}.${field}`.replace(/[^\w.-]/g, "").slice(0, 80);
}

function onFocusIn(e: FocusEvent) {
  const el = e.target as Element | null;
  const k = el && fieldKey(el);
  if (k && once(`f:${k}`)) track("field_focus", { k });
}

function onInput(e: Event) {
  const el = e.target as Element | null;
  const k = el && fieldKey(el);
  if (k && once(`i:${k}`)) track("field_input", { k });
}

function onSubmit(e: Event) {
  const form = e.target as HTMLFormElement;
  track("form_submit", { k: form.getAttribute("data-track-form") || form.id || "form" });
}

function onCopy() {
  const n = `${window.getSelection?.() ?? ""}`.trim().length;
  if (n > 5) track("copy", { n });
}

function reportError(message: string, src?: string) {
  if (!page || !message || /ResizeObserver loop/i.test(message)) return;
  const k = maskPii(message).slice(0, 160);
  if (page.errors >= 5 || !once(`e:${k}`)) return;
  page.errors++;
  track("js_error", { k, src });
}

function onError(e: ErrorEvent) {
  if (!e.message) return; // resource load errors carry no message
  const file = (e.filename || "").split("?")[0].split("/").pop() || "";
  reportError(e.message, file ? `${file}:${e.lineno || 0}` : undefined);
}

function onRejection(e: PromiseRejectionEvent) {
  const r = e.reason as { message?: string } | string | undefined;
  reportError(typeof r === "string" ? r : r?.message || "Unhandled rejection");
}

function scanSections() {
  if (!sectionObserver) return;
  document.querySelectorAll("[data-track-section]").forEach((el) => {
    if (observed.has(el)) return;
    observed.add(el);
    sectionObserver!.observe(el);
  });
}

function setupSections() {
  if (typeof IntersectionObserver === "undefined") return;
  sectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const seen = entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= window.innerHeight * 0.5;
        if (!seen) continue;
        const name = entry.target.getAttribute("data-track-section");
        if (name && once(`s:${name}`)) track("section_view", { k: name });
      }
    },
    { threshold: [0, 0.5] },
  );
  let rescan: ReturnType<typeof setTimeout> | null = null;
  try {
    new MutationObserver(() => {
      lastMutation = Date.now();
      if (!rescan) rescan = setTimeout(() => { rescan = null; scanSections(); }, 400);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "open", "aria-expanded", "aria-hidden", "hidden", "data-state"] });
  } catch { /* ignore */ }
}

function setupVitals() {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.responseStart > 0) vitals.ttfb = nav.responseStart;
  } catch { /* ignore */ }
  if (typeof PerformanceObserver === "undefined") return;
  const observe = (type: string, cb: (list: PerformanceObserverEntryList) => void, extra: Record<string, unknown> = {}) => {
    try {
      new PerformanceObserver(cb).observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
    } catch { /* unsupported entry type */ }
  };
  observe("largest-contentful-paint", (list) => {
    if (vitals.lcpFinal || !page?.first) return;
    const entries = list.getEntries();
    const last = entries[entries.length - 1];
    if (last) vitals.lcp = last.startTime;
  });
  observe("layout-shift", (list) => {
    if (!page?.first) return;
    for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
      vitals.cls.add(entry.startTime, entry.value, entry.hadRecentInput);
    }
  });
  observe(
    "event",
    (list) => {
      if (!page?.first) return;
      for (const entry of list.getEntries() as Array<PerformanceEntry & { interactionId?: number }>) {
        const id = entry.interactionId;
        if (!id) continue;
        vitals.inp.set(id, Math.max(vitals.inp.get(id) ?? 0, entry.duration));
      }
    },
    { durationThreshold: 40 },
  );
}

/** Starts tracking once per tab. Returns false when tracking is off (DNT/GPC, SSR). */
export function initTracking(): boolean {
  if (typeof window === "undefined") return false;
  if (enabled) return true;
  if (privacyOptOut()) return false;
  enabled = true;

  let existing = lsGet(VID_KEY);
  const returning = Boolean(existing);
  if (!existing) {
    existing = uuid();
    lsSet(VID_KEY, existing);
  }
  vid = existing.slice(0, 64);
  const secure = window.location.protocol === "https:" ? ";Secure" : "";
  document.cookie = `${VISITOR_COOKIE}=${encodeURIComponent(vid)};path=/;max-age=31536000;SameSite=Lax${secure}`;

  const now = Date.now();
  lastHit = now;
  const stored = parseStoredSession(lsGet(SESS_KEY));
  const ck = campaignKey(parseCampaignParams(window.location.href));
  if (resolveSession(stored, now, ck) === "resume" && stored) {
    sid = stored.id;
    saveSession(now);
  } else {
    beginSession(now, returning);
  }

  const passive = { passive: true, capture: true } as const;
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("click", onClick, passive);
  document.addEventListener("focusin", onFocusIn, passive);
  document.addEventListener("input", onInput, passive);
  document.addEventListener("submit", onSubmit, passive);
  document.addEventListener("copy", onCopy, passive);
  for (const type of ["pointerdown", "keydown", "touchstart", "mousemove"]) document.addEventListener(type, onActivity, passive);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  setupSections();
  setupVitals();
  return true;
}

/** Call on every route change with pathname + search. */
export function trackPage(fullPage: string) {
  if (!enabled) return;
  if (page && page.page === fullPage.slice(0, 2000)) return;
  startPage(fullPage);
}
