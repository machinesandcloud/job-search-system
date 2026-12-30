import Link from "next/link";
import { COACHING_ADMIN_STYLES } from "@/lib/coaching/admin-format";
import { requireCoachAdminSession } from "@/lib/coach-admin-auth";
import { demoBookings, loadAdminBookings, type AdminBookingRow } from "@/lib/coaching/admin-data";
import { BookingAdminRow, CoachingTabs } from "@/components/coaching/admin-coaching";

export const dynamic = "force-dynamic";

const SCOPES = [
  { id: "upcoming", label: "Upcoming" },
  { id: "attention", label: "Needs attention" },
  { id: "past", label: "Past & canceled" },
] as const;

export default async function CoachingBookingsPage({ searchParams }: { searchParams: Promise<{ demo?: string; scope?: string }> }) {
  await requireCoachAdminSession();
  const params = await searchParams;
  const demo = process.env.NODE_ENV !== "production" && params.demo === "1";
  const scope = SCOPES.find((s) => s.id === params.scope)?.id ?? "upcoming";

  let rows: AdminBookingRow[] = [];
  let loadError: string | null = null;
  if (demo) {
    const all = demoBookings();
    rows = scope === "attention" ? all.filter((b) => b.refundStatus === "requested" || b.status === "paid") : scope === "past" ? all.filter((b) => b.status === "canceled") : all.filter((b) => b.status === "confirmed");
  } else {
    try {
      rows = await loadAdminBookings(scope);
    } catch (error) {
      console.error("[coach-admin/coaching/bookings] load failed", error);
      loadError = "Bookings could not be loaded. If this is a fresh deploy, check that the human-coaching migration ran.";
    }
  }
  const q = demo ? "&demo=1" : "";

  return (
    <div className="cc-wrap">
      <style dangerouslySetInnerHTML={{ __html: COACHING_ADMIN_STYLES }} />
      <div className="cc-head">
        <div>
          <h1 className="cc-h1">Coaching sessions</h1>
          <p className="cc-sub">Times in US Central · refunds are issued manually in Stripe, then marked here{demo ? " · sample data" : ""}</p>
        </div>
        <CoachingTabs demo={demo} />
      </div>
      <nav className="cc-tabs" aria-label="Booking filter" style={{ alignSelf: "flex-start" }}>
        {SCOPES.map((s) => (
          <Link key={s.id} href={`/coach-admin/coaching/bookings?scope=${s.id}${q}`} aria-current={s.id === scope ? "page" : undefined}>{s.label}</Link>
        ))}
      </nav>
      {loadError ? <div className="cc-card" style={{ padding: 14, fontSize: 13, color: "#B45309" }}>{loadError}</div> : null}
      <div className="cc-card">
        {rows.length === 0 && !loadError ? (
          <p className="cc-help" style={{ padding: 14 }}>Nothing here.</p>
        ) : (
          <ul className="cc-list">
            {rows.map((b) => <BookingAdminRow key={b.id} b={b} demo={demo} />)}
          </ul>
        )}
      </div>
    </div>
  );
}
