-- Marketing attribution captured at signup (first + last touch).
-- Separate table so existing "User" queries are unaffected if this runs late.
CREATE TABLE IF NOT EXISTS "UserAttribution" (
    "userId"     UUID         NOT NULL,
    "source"     TEXT         NOT NULL,
    "firstTouch" JSONB,
    "lastTouch"  JSONB,
    "method"     TEXT,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserAttribution_pkey" PRIMARY KEY ("userId")
);

CREATE INDEX IF NOT EXISTS "UserAttribution_source_idx" ON "UserAttribution"("source");
CREATE INDEX IF NOT EXISTS "UserAttribution_createdAt_idx" ON "UserAttribution"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserAttribution_userId_fkey') THEN
    ALTER TABLE "UserAttribution"
      ADD CONSTRAINT "UserAttribution_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
