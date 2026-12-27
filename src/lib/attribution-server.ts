import { Prisma } from "@prisma/client";
import { prisma, isDatabaseReady } from "@/lib/db";
import {
  attributionSourceKey,
  readAttributionFromCookieHeader,
  sanitizeAttribution,
  type Attribution,
} from "@/lib/attribution";

/** Reads zari_attr from the request cookies. Never throws. */
export function readAttributionFromRequest(request: Request): Attribution | null {
  try {
    return readAttributionFromCookieHeader(request.headers.get("cookie"));
  } catch {
    return null;
  }
}

/**
 * Stores attribution for a newly created user. First write wins (a later login
 * never overwrites how they originally arrived). Non-fatal: signup must never
 * fail because attribution could not be saved.
 */
export async function saveUserAttribution(
  userId: string,
  attr: Attribution | null,
  method: "email" | "google",
): Promise<string> {
  const clean = sanitizeAttribution(attr);
  const source = attributionSourceKey(clean);
  if (!isDatabaseReady()) return source;
  try {
    await prisma.userAttribution.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        source,
        method,
        firstTouch: clean ? (clean.first as Prisma.InputJsonValue) : Prisma.DbNull,
        lastTouch: clean ? (clean.last as Prisma.InputJsonValue) : Prisma.DbNull,
      },
    });
  } catch (error) {
    console.warn("[attribution] save skipped", error instanceof Error ? error.message : error);
  }
  return source;
}

/** Stored attribution for a user, or null. Never throws. */
export async function getUserAttribution(userId: string): Promise<{ source: string; attribution: Attribution | null } | null> {
  if (!isDatabaseReady()) return null;
  try {
    const row = await prisma.userAttribution.findUnique({ where: { userId } });
    if (!row) return null;
    return {
      source: row.source,
      attribution: sanitizeAttribution({ first: row.firstTouch, last: row.lastTouch }),
    };
  } catch {
    return null;
  }
}
