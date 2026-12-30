import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { isDatabaseReady, prisma } from "@/lib/db";
import { lookupCity } from "@/lib/geoip";
import { getCurrentUserId, sessionCookieName } from "@/lib/mvp/auth";
import { parseTrackBatch, parseUA, type TrackBatch } from "@/lib/track-ingest";
import { pathOf } from "@/lib/visitor-analytics";

export const runtime = "nodejs";

function getIp(req: NextRequest): string | null {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    null
  );
}

function getGeo(req: NextRequest) {
  // Netlify provides x-nf-geo as a JSON blob with richer data than individual headers.
  // Format: {"country":{"code":"US","name":"United States"},"city":"New York","subdivision":{"code":"NY","name":"New York"},"timezone":"America/New_York","latitude":40.71,"longitude":-74.00}
  const nfGeo = req.headers.get("x-nf-geo");
  if (nfGeo) {
    try {
      const g = JSON.parse(nfGeo) as {
        country?:     { code?: string; name?: string };
        city?:        string;
        subdivision?: { code?: string; name?: string };
        timezone?:    string;
      };
      return {
        country:  g.country?.code   || req.headers.get("x-country")  || req.headers.get("cf-ipcountry") || null,
        city:     g.city            || req.headers.get("x-city")     || null,
        region:   g.subdivision?.code || g.subdivision?.name || req.headers.get("x-region") || null,
        timezone: g.timezone        || req.headers.get("x-timezone") || null,
      };
    } catch { /* fall through to individual headers */ }
  }
  return {
    country:  req.headers.get("x-country")  || req.headers.get("cf-ipcountry") || req.headers.get("x-vercel-ip-country") || null,
    city:     req.headers.get("x-city")     || req.headers.get("x-vercel-ip-city") || null,
    region:   req.headers.get("x-region")   || req.headers.get("x-vercel-ip-country-region") || null,
    timezone: req.headers.get("x-timezone") || req.headers.get("x-vercel-ip-timezone") || null,
  };
}

async function enrichGeoByIp(ip: string): Promise<{ city?: string | null; region?: string | null; country?: string | null; timezone?: string | null } | null> {
  // 1. Try local GeoLite2 database (bundled at build time — fast, no rate limit)
  const local = await lookupCity(ip);
  if (local) return local;

  // 2. Fall back to ipapi.co when the local db isn't available (e.g. dev environment)
  try {
    if (/^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|fc|fd)/i.test(ip)) return null;
    const res = await fetch(`https://ipapi.co/${ip}/json/`, {
      signal: AbortSignal.timeout(2500),
      headers: { "User-Agent": "zaricoach-analytics/1.0" },
    });
    if (!res.ok) return null;
    const d = await res.json() as Record<string, unknown>;
    if (d.error) return null;
    return {
      city:     typeof d.city === "string"         ? d.city         : null,
      region:   typeof d.region_code === "string"  ? d.region_code  : (typeof d.region === "string" ? d.region : null),
      country:  typeof d.country_code === "string" ? d.country_code : null,
      timezone: typeof d.timezone === "string"     ? d.timezone     : null,
    };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  if (!isDatabaseReady()) {
    return NextResponse.json({ ok: true, skipped: true });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const type = body.type as string;

    // ── v2: one batch = optional session + page views + page ends + events ───
    if (type === "v2") {
      const batch = parseTrackBatch(body);
      if (!batch) return NextResponse.json({ error: "Invalid batch" }, { status: 400 });
      await ingestBatch(request, batch);
      return NextResponse.json({ ok: true });
    }

    // ── Session creation ──────────────────────────────────────────────────────
    if (type === "session") {
      const visitorId = body.visitorId as string;
      if (!visitorId) return NextResponse.json({ error: "Missing visitorId" }, { status: 400 });

      const ua = request.headers.get("user-agent") || "";
      const { browser, os, device } = parseUA(ua);
      const ip  = getIp(request);
      const geo = getGeo(request);

      // When Netlify headers don't carry full city/region data, enrich via GeoLite2
      // (bundled mmdb, no rate limit) falling back to ipapi.co in dev environments.
      if ((!geo.city || !geo.region) && ip) {
        const enriched = await enrichGeoByIp(ip);
        if (enriched) {
          if (!geo.city     && enriched.city)     geo.city     = enriched.city;
          if (!geo.region   && enriched.region)   geo.region   = enriched.region;
          if (!geo.country  && enriched.country)  geo.country  = enriched.country;
          if (!geo.timezone && enriched.timezone) geo.timezone = enriched.timezone;
        }
      }

      const session = await prisma.visitorSession.create({
        data: {
          visitorId:        visitorId.slice(0, 64),
          ipAddress:        null, // never stored raw; used only for the geo lookup above
          userAgent:        ua.slice(0, 1000),
          browser,
          os,
          device,
          country:          geo.country,
          city:             geo.city,
          region:           geo.region,
          timezone:         geo.timezone,
          referrer:         (body.referrer as string)?.slice(0, 2000)         ?? null,
          landingPage:      (body.landingPage as string)?.slice(0, 2000)      ?? null,
          landingPageTitle: (body.landingPageTitle as string)?.slice(0, 300)  ?? null,
          utmSource:        (body.utmSource as string)?.slice(0, 200)         ?? null,
          utmMedium:        (body.utmMedium as string)?.slice(0, 200)         ?? null,
          utmCampaign:      (body.utmCampaign as string)?.slice(0, 200)       ?? null,
          language:         (body.language as string)?.slice(0, 20)           ?? null,
          screenWidth:      typeof body.screenWidth === "number" ? body.screenWidth : null,
          screenHeight:     typeof body.screenHeight === "number" ? body.screenHeight : null,
        },
      });

      return NextResponse.json({ ok: true, sessionDbId: session.id });
    }

    // ── Page view ─────────────────────────────────────────────────────────────
    if (type === "pageview") {
      const { sessionDbId, page, title, referrer } = body as Record<string, string>;
      if (!sessionDbId || !page) return NextResponse.json({ error: "Missing required fields" }, { status: 400 });

      const [pv] = await prisma.$transaction([
        prisma.visitorPageView.create({
          data: {
            sessionId: sessionDbId,
            page:      page.slice(0, 2000),
            path:      pathOf(page),
            title:     title?.slice(0, 300) ?? null,
            referrer:  referrer?.slice(0, 2000) ?? null,
          },
        }),
        prisma.visitorSession.update({
          where: { id: sessionDbId },
          data:  { lastSeenAt: new Date() },
        }),
      ]);

      return NextResponse.json({ ok: true, pageViewId: pv.id });
    }

    // ── Duration update ───────────────────────────────────────────────────────
    if (type === "duration") {
      const pageViewId = body.pageViewId as string;
      const duration   = body.duration as number;
      if (!pageViewId || typeof duration !== "number") {
        return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
      }
      await prisma.visitorPageView.update({
        where: { id: pageViewId },
        data:  { duration: Math.round(Math.max(0, Math.min(duration, 86400))) },
      });
      return NextResponse.json({ ok: true });
    }

    // ── Granular event batch ──────────────────────────────────────────────────
    if (type === "events") {
      const sessionDbId = body.sessionDbId as string;
      const pageViewId  = body.pageViewId as string | undefined;
      const events      = body.events as Array<{
        type: string; page: string; data?: Record<string, unknown>; timestamp?: string;
      }>;

      if (!sessionDbId || !Array.isArray(events) || events.length === 0) {
        return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
      }

      await prisma.visitorEvent.createMany({
        data: events.slice(0, 100).map((e) => ({
          sessionId:  sessionDbId,
          pageViewId: pageViewId || null,
          type:       (e.type || "unknown").slice(0, 50),
          page:       (e.page || "/").slice(0, 2000),
          data:       e.data !== undefined && e.type !== "copy" ? (e.data as Prisma.InputJsonValue) : Prisma.DbNull,
          createdAt:  e.timestamp ? new Date(e.timestamp) : new Date(),
        })),
      });

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown event type" }, { status: 400 });
  } catch (err: unknown) {
    console.error("[track] error:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ ok: true, skipped: true });
  }
}

async function resolveGeo(request: NextRequest) {
  const geo = getGeo(request);
  const ip = getIp(request);
  if ((!geo.city || !geo.region) && ip) {
    const enriched = await enrichGeoByIp(ip);
    if (enriched) {
      if (!geo.city && enriched.city) geo.city = enriched.city;
      if (!geo.region && enriched.region) geo.region = enriched.region;
      if (!geo.country && enriched.country) geo.country = enriched.country;
      if (!geo.timezone && enriched.timezone) geo.timezone = enriched.timezone;
    }
  }
  return geo;
}

/**
 * Writes one v2 batch. Session first (idempotent: the id comes from the browser,
 * duplicates are skipped), then page views, then events + page-end metrics.
 * The raw IP is used only for the geo lookup and never stored.
 */
async function ingestBatch(request: NextRequest, batch: TrackBatch) {
  const now = new Date();
  if (batch.session) {
    const s = batch.session;
    const ua = request.headers.get("user-agent") || "";
    const parsed = parseUA(ua);
    const geo = await resolveGeo(request);
    const userId = request.cookies.get(sessionCookieName)?.value ? await getCurrentUserId().catch(() => null) : null;
    await prisma.visitorSession.createMany({
      skipDuplicates: true,
      data: [{
        id: batch.sid,
        visitorId: batch.vid,
        userId,
        ipAddress: null,
        userAgent: ua.slice(0, 1000),
        browser: parsed.browser,
        os: parsed.os,
        device: s.webdriver ? "bot" : parsed.device,
        country: geo.country,
        city: geo.city,
        region: geo.region,
        timezone: geo.timezone,
        referrer: s.referrer,
        landingPage: s.landingPage,
        landingPath: s.landingPath,
        landingPageTitle: s.landingPageTitle,
        utmSource: s.utmSource,
        utmMedium: s.utmMedium,
        utmCampaign: s.utmCampaign,
        utmContent: s.utmContent,
        utmTerm: s.utmTerm,
        hasFbclid: s.hasFbclid,
        placement: s.placement,
        siteSource: s.siteSource,
        language: s.language,
        screenWidth: s.screenWidth,
        screenHeight: s.screenHeight,
        viewportWidth: s.viewportWidth,
        viewportHeight: s.viewportHeight,
        isReturning: s.isReturning,
        firstSeenAt: now,
        lastSeenAt: now,
      }],
    });
  }

  if (batch.pageViews.length > 0) {
    await prisma.visitorPageView.createMany({
      skipDuplicates: true,
      data: batch.pageViews.map((pv) => ({
        id: pv.id,
        sessionId: batch.sid,
        page: pv.page,
        path: pv.path,
        title: pv.title,
        referrer: pv.referrer,
        createdAt: pv.createdAt,
      })),
    });
  }

  const writes: Promise<unknown>[] = [
    prisma.visitorSession.updateMany({ where: { id: batch.sid }, data: { lastSeenAt: now } }),
  ];
  if (batch.events.length > 0) {
    writes.push(prisma.visitorEvent.createMany({
      data: batch.events.map((e) => ({
        sessionId: batch.sid,
        pageViewId: e.pageViewId,
        type: e.type,
        page: e.page,
        data: e.data ? (e.data as Prisma.InputJsonValue) : Prisma.DbNull,
        createdAt: e.createdAt,
      })),
    }));
  }
  for (const end of batch.pageEnds) {
    writes.push(prisma.visitorPageView.updateMany({
      where: { id: end.id, sessionId: batch.sid },
      data: {
        activeMs: end.activeMs,
        maxScroll: end.maxScroll,
        duration: end.duration,
        ...(end.ttfbMs !== undefined ? { ttfbMs: end.ttfbMs } : {}),
        ...(end.lcpMs !== undefined ? { lcpMs: end.lcpMs } : {}),
        ...(end.cls !== undefined ? { cls: end.cls } : {}),
        ...(end.inpMs !== undefined ? { inpMs: end.inpMs } : {}),
      },
    }));
  }
  await Promise.all(writes);
}
