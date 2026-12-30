import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { MemberCoaching } from "@/components/coaching/member-coaching";
import { resolveCoachingViewer } from "@/lib/coaching/service";
import { buildDemoCoachingPageData, loadCoachingPageData, type CoachingPageData } from "@/lib/coaching/page-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your Zari coach",
  robots: { index: false, follow: false },
};

export default async function CoachingPage({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const params = await searchParams;
  // Sample data only outside production, for local layout checks without a database.
  const demo = process.env.NODE_ENV !== "production" && Boolean(params.demo);

  let data: CoachingPageData;
  if (demo) {
    data = buildDemoCoachingPageData(params.demo);
  } else {
    const viewer = await resolveCoachingViewer().catch(() => null);
    if (!viewer) redirect("/login?next=/coaching");
    data = await loadCoachingPageData(viewer);
  }

  return (
    <Suspense>
      <MemberCoaching data={data} />
    </Suspense>
  );
}
