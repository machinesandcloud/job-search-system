"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ATTRIBUTION_COOKIE,
  ATTRIBUTION_MAX_AGE_SECONDS,
  mergeAttribution,
  parseAttributionCookie,
  serializeAttribution,
  touchFromLocation,
} from "@/lib/attribution";

function readCookie(name: string) {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

/**
 * Writes the first-party zari_attr cookie (first touch + last campaign touch).
 * Mounted once in the root layout. document.referrer is only meaningful on the
 * first page of a visit, so later client-side navigations pass no referrer.
 */
export function AttributionCapture() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() || "";
  const firstRun = useRef(true);

  useEffect(() => {
    try {
      const referrer = firstRun.current ? document.referrer : null;
      firstRun.current = false;
      const touch = touchFromLocation({ href: window.location.href, referrer });
      if (!touch) return;
      const existing = parseAttributionCookie(readCookie(ATTRIBUTION_COOKIE));
      const merged = mergeAttribution(existing, touch);
      if (!merged || merged === existing) return;
      const value = serializeAttribution(merged);
      if (!value) return;
      const secure = window.location.protocol === "https:" ? ";Secure" : "";
      document.cookie = `${ATTRIBUTION_COOKIE}=${value};path=/;max-age=${ATTRIBUTION_MAX_AGE_SECONDS};SameSite=Lax${secure}`;
    } catch {
      /* attribution is best-effort */
    }
  }, [pathname, search]);

  return null;
}
