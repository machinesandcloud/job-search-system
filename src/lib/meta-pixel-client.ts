/**
 * Browser-side Meta Pixel helpers. Everything here is a no-op unless
 * NEXT_PUBLIC_META_PIXEL_ID is set and the pixel script has loaded.
 */

export const META_PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();

type Fbq = (...args: unknown[]) => void;

function getFbq(): Fbq | null {
  if (!META_PIXEL_ID || typeof window === "undefined") return null;
  const fbq = (window as unknown as { fbq?: Fbq }).fbq;
  return typeof fbq === "function" ? fbq : null;
}

const STANDARD_EVENTS = new Set([
  "PageView",
  "ViewContent",
  "CompleteRegistration",
  "InitiateCheckout",
  "Purchase",
  "Lead",
  "Subscribe",
]);

/** Fire a pixel event. Pass the same eventId the server sends via CAPI so Meta deduplicates. */
export function trackMeta(event: string, params: Record<string, unknown> = {}, eventId?: string | null, attempt = 0) {
  if (!META_PIXEL_ID || typeof window === "undefined") return;
  try {
    const fbq = getFbq();
    if (!fbq) {
      // The base snippet loads afterInteractive, so early page effects can run first. Retry briefly.
      if (attempt < 20) window.setTimeout(() => trackMeta(event, params, eventId, attempt + 1), 250);
      return;
    }
    const method = STANDARD_EVENTS.has(event) ? "track" : "trackCustom";
    if (eventId) fbq(method, event, params, { eventID: eventId });
    else fbq(method, event, params);
  } catch {
    /* tracking must never break the page */
  }
}

/**
 * If the landing URL has fbclid and the pixel hasn't already stored it in _fbc
 * (blocked script, slow load), write the cookie ourselves so the server can
 * pass fbc to CAPI. Format: fb.1.<ms timestamp>.<fbclid>.
 */
export function captureFbclid(search: string) {
  if (!META_PIXEL_ID || typeof document === "undefined") return;
  try {
    const fbclid = new URLSearchParams(search).get("fbclid");
    if (!fbclid || fbclid.length > 500) return;
    const existing = document.cookie.match(/(?:^|;\s*)_fbc=([^;]+)/);
    if (existing && decodeURIComponent(existing[1]).endsWith(`.${fbclid}`)) return;
    const value = `fb.1.${Date.now()}.${fbclid}`;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `_fbc=${encodeURIComponent(value)}; Max-Age=${90 * 24 * 60 * 60}; Path=/; SameSite=Lax${secure}`;
  } catch {
    /* ignore */
  }
}
