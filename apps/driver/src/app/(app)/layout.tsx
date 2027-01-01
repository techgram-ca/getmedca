import { redirect } from "next/navigation";
import { ForbiddenError, UnauthorizedError } from "@getmed/core/errors";
import { logout } from "@/lib/actions/auth";
import { requireDriver } from "@getmed/core/auth";
import { openCollectionCountForDriver } from "@getmed/core/collections";
import { NoAccess, PushOptIn } from "@getmed/ui";
import { AppShell } from "@/components/app-shell";
import { LiveDeliveries } from "@/components/live-deliveries";
import { LocationBeacon } from "@/components/location-beacon";
import { savePushSubscription } from "@/lib/actions/orders";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  let ctx: Awaited<ReturnType<typeof requireDriver>>;
  try {
    ctx = await requireDriver();
  } catch (err) {
    // Not signed in at all: the login page is the right place, and there is
    // no cookie for the proxy to bounce back on.
    if (err instanceof UnauthorizedError) redirect("/login");
    // Signed in, with the role on the profile, and still refused — no
    // driver record, or one that has been switched off. Redirecting here
    // would loop: the proxy only reads the role, so /login sends them
    // straight back. Say so and let them end the session.
    if (err instanceof ForbiddenError) return <NoAccess message={err.message} signOut={logout} />;
    throw err;
  }
  const openCollections = await openCollectionCountForDriver(ctx.driver.id, { db: ctx.db });
  return (
    <AppShell
      driverName={ctx.driver.name}
      openCollections={openCollections}
      // Read once per request on the server, not during a React render: this
      // is a dynamic page, so it is a fresh number every time the round is
      // built, and that is what the staleness clock measures.
      // eslint-disable-next-line react-hooks/purity
      loadedAt={Date.now()}
    >
      {/* Whether this phone is subscribed is read from the phone, not
          from the driver's row: a driver signed in on two is subscribed on
          each separately. */}
      <PushOptIn
        vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY}
        message="Get notified on this phone when you're assigned a delivery."
        save={savePushSubscription}
      />
      <LiveDeliveries driverId={ctx.driver.id} />
      {/* Reports only where location is already allowed; never prompts. */}
      <LocationBeacon />
      {children}
    </AppShell>
  );
}
