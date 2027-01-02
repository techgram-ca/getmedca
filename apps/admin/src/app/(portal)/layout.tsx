import { redirect } from "next/navigation";
import { ForbiddenError, UnauthorizedError } from "@getmed/core/errors";
import { logout } from "@/lib/actions/auth";
import { requireAdmin } from "@getmed/core/auth";
import { NoAccess, PushOptIn } from "@getmed/ui";
import { PortalShell } from "@/components/portal-shell";
import { savePushSubscription } from "@/lib/actions/push";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  let ctx: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    ctx = await requireAdmin();
  } catch (err) {
    // Not signed in at all: the login page is the right place, and there is
    // no cookie for the proxy to bounce back on.
    if (err instanceof UnauthorizedError) redirect("/login");
    // Signed in, with the role on the profile, and still refused — no
    // admin record, or one that has been switched off. Redirecting here
    // would loop: the proxy only reads the role, so /login sends them
    // straight back. Say so and let them end the session.
    if (err instanceof ForbiddenError) return <NoAccess message={err.message} signOut={logout} />;
    throw err;
  }
  const { db } = ctx;
  const [{ count: escalations }, { count: pendingPharmacies }, { count: support }, { count: queries }] =
    await Promise.all([
      db.from("orders").select("id", { count: "exact", head: true }).not("escalated_at", "is", null).neq("escalation_status", "resolved"),
      db.from("pharmacies").select("id", { count: "exact", head: true }).eq("status", "pending").not("submitted_at", "is", null),
      db.from("support_messages").select("id", { count: "exact", head: true }).eq("resolved", false),
      // Nothing closes a query except an admin writing down what happened,
      // so it has to be visible without opening the tab to look.
      db.from("collections").select("id", { count: "exact", head: true }).not("disputed_at", "is", null).is("resolved_at", null),
    ]);
  return (
    <PortalShell counts={{ escalations: escalations ?? 0, pharmacies: pendingPharmacies ?? 0, support: support ?? 0, collections: queries ?? 0 }}>
      {/* In the shell rather than on one page: the point of it is to be
          seen by an admin who has not turned notifications on yet, and
          there is no page they are guaranteed to visit. */}
      <PushOptIn
        vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY}
        message="Get notified on this device when an order is rejected, cancelled, times out or fails delivery."
        save={savePushSubscription}
      />
      {children}
    </PortalShell>
  );
}
