-- Granular first-party visitor analytics (ads report, landing funnels, friction feed).
-- Additive only: new nullable columns / defaults and new indexes. Nothing dropped or rewritten.

-- VisitorSession: full UTMs, Meta placement, viewport, landing path, returning flag
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "landingPath"    TEXT;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "utmContent"     TEXT;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "utmTerm"        TEXT;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "hasFbclid"      BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "placement"      TEXT;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "siteSource"     TEXT;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "viewportWidth"  INTEGER;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "viewportHeight" INTEGER;
ALTER TABLE "VisitorSession" ADD COLUMN IF NOT EXISTS "isReturning"    BOOLEAN;

-- VisitorPageView: clean path, active time, scroll depth, Core Web Vitals
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "path"      TEXT;
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "activeMs"  INTEGER;
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "maxScroll" INTEGER;
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "ttfbMs"    INTEGER;
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "lcpMs"     INTEGER;
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "cls"       DOUBLE PRECISION;
ALTER TABLE "VisitorPageView" ADD COLUMN IF NOT EXISTS "inpMs"     INTEGER;

-- Indexes for the grouped report queries
CREATE INDEX IF NOT EXISTS "VisitorSession_userId_idx"                  ON "VisitorSession"("userId");
CREATE INDEX IF NOT EXISTS "VisitorSession_landingPath_firstSeenAt_idx" ON "VisitorSession"("landingPath", "firstSeenAt");
CREATE INDEX IF NOT EXISTS "VisitorPageView_path_createdAt_idx"         ON "VisitorPageView"("path", "createdAt");
CREATE INDEX IF NOT EXISTS "VisitorEvent_page_createdAt_idx"            ON "VisitorEvent"("page", "createdAt");
