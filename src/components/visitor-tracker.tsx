"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { initTracking, trackPage } from "@/lib/track-client";

/**
 * First-party visitor analytics (sessions, page views, clicks, scroll, sections,
 * form funnel, rage/dead clicks, JS errors, Core Web Vitals). Renders nothing;
 * all work happens in passive listeners and batched beacons in track-client.ts.
 * Off for Do Not Track / Global Privacy Control and on admin pages.
 */
export function VisitorTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() || "";

  useEffect(() => {
    if (initTracking()) trackPage(pathname + (search ? `?${search}` : ""));
  }, [pathname, search]);

  return null;
}
