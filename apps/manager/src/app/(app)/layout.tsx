import { redirect } from "next/navigation";
import { ForbiddenError, UnauthorizedError } from "@getmed/core/errors";
import { logout } from "@/lib/actions/auth";
import { requireManager } from "@getmed/core/auth";
import { openCollectionCount } from "@getmed/core/collections";
import { NoAccess, PushOptIn } from "@getmed/ui";
import { AppShell } from "@/components/app-shell";
import { LiveDispatch } from "@/components/live-dispatch";
import { savePushSubscription } from "@/lib/actions/push";

export const dynamic = "force-dynamic";

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  let ctx: Awaited<ReturnType<typeof requireManager>>;
  try {
    ctx = await requireManager();
  } catch (err) {
    // Not signed in at all: the login page is the right place, and there is
    // no cookie for the proxy to bounce back on.
    if (err instanceof UnauthorizedError) redirect("/login");
    // Signed in, with the role on the profile, and still refused — no
    // dispatch record, or one that has been switched off. Redirecting here
    // would loop: the proxy only reads the role, so /login sends them
    // straight back. Say so and let them end the session.
    if (err instanceof ForbiddenError) return <NoAccess message={err.message} signOut={logout} />;
    throw err;
  }
  // A number, not the board: the nav is on every page, and the board
  // pulls names, addresses and handover history a badge does not need.
  const openCollections = await openCollectionCount();
  return (
    <AppShell
      managerName={ctx.manager.name}
      // Read once per request on the server, not during a React render: this
      // is a dynamic page, so it is a fresh number every time the board is
      // built, and that is exactly what the staleness clock is measuring.
      // eslint-disable-next-line react-hooks/purity
      loadedAt={Date.now()}
      openCollections={openCollections}
    >
      {/* In the shell, not on the board: a dispatcher who has not turned
          notifications on is the one person this app is useless to when
          their phone is in a pocket. */}
      {/* The spacing belongs to the prompt, not to a wrapper around it.
          PushOptIn renders nothing once notifications are on, which is most
          of the time — and the wrapper's padding stayed behind as a white
          band between the header and the board. */}
      <PushOptIn
        vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY}
        message="Get notified on this device when an order comes in or changes."
        save={savePushSubscription}
        className="mx-3 mt-3 mb-0"
      />
      <LiveDispatch />
      {children}
    </AppShell>
  );
}
