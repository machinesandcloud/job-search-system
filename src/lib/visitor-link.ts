import { prisma, isDatabaseReady } from "@/lib/db";

/** Mirrors VISITOR_COOKIE in track-client.ts (kept here so server code never imports browser code). */
const VISITOR_COOKIE = "zari_vid";
const LINK_LOOKBACK_MS = 90 * 86_400_000;

export function readVisitorIdFromRequest(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0 || part.slice(0, idx).trim() !== VISITOR_COOKIE) continue;
    let value = part.slice(idx + 1).trim();
    try { value = decodeURIComponent(value); } catch { return null; }
    return /^[\w-]{8,64}$/.test(value) ? value : null;
  }
  return null;
}

/**
 * Links this browser's anonymous visitor sessions (zari_vid cookie) to a user
 * after signup or login, so ads/landing reports can follow a visitor through
 * signup, activation, checkout and payment. Only fills sessions that have no
 * user yet. Never throws; auth must not fail because analytics could not write.
 */
export async function linkVisitorToUser(request: Request, userId: string): Promise<number> {
  if (!isDatabaseReady() || !userId) return 0;
  const visitorId = readVisitorIdFromRequest(request);
  if (!visitorId) return 0;
  try {
    const res = await prisma.visitorSession.updateMany({
      where: { visitorId, userId: null, firstSeenAt: { gte: new Date(Date.now() - LINK_LOOKBACK_MS) } },
      data: { userId },
    });
    return res.count;
  } catch (error) {
    console.warn("[visitor-link] skipped", error instanceof Error ? error.message : error);
    return 0;
  }
}
