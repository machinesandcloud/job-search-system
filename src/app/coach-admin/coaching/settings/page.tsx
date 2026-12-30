import { COACHING_ADMIN_STYLES } from "@/lib/coaching/admin-format";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import { demoSettings, loadAdminSettings, type AdminSettingsView } from "@/lib/coaching/admin-data";
import { CoachingSettingsEditor, CoachingTabs } from "@/components/coaching/admin-coaching";

export const dynamic = "force-dynamic";

export default async function CoachingSettingsPage({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const session = await requireCoachAdminSession();
  const params = await searchParams;
  const demo = process.env.NODE_ENV !== "production" && params.demo === "1";

  let settings: AdminSettingsView | null = null;
  let loadError: string | null = null;
  if (demo) settings = demoSettings();
  else {
    try {
      settings = await loadAdminSettings();
    } catch (error) {
      console.error("[coach-admin/coaching/settings] load failed", error);
      loadError = "Settings could not be loaded. If this is a fresh deploy, check that the human-coaching migration ran.";
    }
  }

  return (
    <div className="cc-wrap">
      <style dangerouslySetInnerHTML={{ __html: COACHING_ADMIN_STYLES }} />
      <div className="cc-head">
        <div>
          <h1 className="cc-h1">Availability</h1>
          <p className="cc-sub">
            {settings ? `${settings.openSlotsNext4Weeks} open slots in the next 4 weeks · cap ${settings.weeklyCap}/week` : ""}{demo ? " · sample data" : ""}
          </p>
        </div>
        <CoachingTabs demo={demo} />
      </div>
      {loadError ? <div className="cc-card" style={{ padding: 14, fontSize: 13, color: "#B45309" }}>{loadError}</div> : null}
      {settings ? (
        session.role === "admin" ? (
          <CoachingSettingsEditor initial={settings} demo={demo} />
        ) : (
          <div className="cc-card" style={{ padding: 14, fontSize: 13, color: "var(--ca-text2)" }}>Only admins can change availability.</div>
        )
      ) : null}
    </div>
  );
}
