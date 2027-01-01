import { redirect } from "next/navigation";
import { ForbiddenError, UnauthorizedError } from "@getmed/core/errors";
import { logout } from "@/lib/actions/auth";
import { requirePharmacy } from "@getmed/core/auth";
import { getPlatformSettings } from "@getmed/core/settings";
import { Alert, NoAccess } from "@getmed/ui";
import { DashboardShell } from "@/components/dashboard-shell";
import { RealtimeOrders } from "@/components/realtime-orders";
import { openCollectionCount } from "@getmed/core/collections";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  let ctx: Awaited<ReturnType<typeof requirePharmacy>>;
  try {
    ctx = await requirePharmacy();
  } catch (err) {
    // Not signed in at all: the login page is the right place, and there is
    // no cookie for the proxy to bounce back on.
    if (err instanceof UnauthorizedError) redirect("/login");
    // Signed in, with the role on the profile, and still refused — no
    // pharmacy record, or one that has been switched off. Redirecting here
    // would loop: the proxy only reads the role, so /login sends them
    // straight back. Say so and let them end the session.
    if (err instanceof ForbiddenError) return <NoAccess message={err.message} signOut={logout} />;
    throw err;
  }
  const { pharmacy, db } = ctx;
  if (!pharmacy.submitted_at) redirect("/signup");
  const [{ data: full }, settings] = await Promise.all([
    db.from("pharmacies").select("notify_sound, inactive_reason").eq("id", pharmacy.id).maybeSingle(),
    getPlatformSettings(db),
  ]);

  // A number, not the board: the nav is on every page.
  const openCollections = await openCollectionCount(pharmacy.id);
  return (
    <DashboardShell
      pharmacyName={pharmacy.name ?? "Your pharmacy"}
      status={pharmacy.status}
      openCollections={openCollections}
    >
      <RealtimeOrders pharmacyId={pharmacy.id} sound={full?.notify_sound ?? true} slaMinutes={settings.sla_minutes} />
      {pharmacy.status === "pending" ? (
        <Alert tone="info" title="Your profile is under review" className="mb-6">
          Our team is verifying your licence. You'll be visible to patients as soon as you're approved — usually within one business day.
        </Alert>
      ) : null}
      {pharmacy.status === "inactive" ? (
        <Alert tone="warning" title="Your pharmacy is currently inactive" className="mb-6">
          {full?.inactive_reason ?? "You are not visible in patient search."} Contact GetMed support to reactivate.
        </Alert>
      ) : null}
      {children}
    </DashboardShell>
  );
}
