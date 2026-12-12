import { redirect } from "next/navigation";
import { requireManager } from "@getmed/core/auth";
import { PushOptIn } from "@getmed/ui";
import { AppShell } from "@/components/app-shell";
import { savePushSubscription } from "@/lib/actions/push";

export const dynamic = "force-dynamic";

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  let ctx: Awaited<ReturnType<typeof requireManager>>;
  try {
    ctx = await requireManager();
  } catch {
    redirect("/login");
  }
  return (
    <AppShell managerName={ctx.manager.name}>
      {/* In the shell, not on the board: a dispatcher who has not turned
          notifications on is the one person this app is useless to when
          their phone is in a pocket. */}
      <div className="px-3 pt-3">
        <PushOptIn
          vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY}
          message="Get notified on this device when an order comes in or changes."
          save={savePushSubscription}
          className="mb-0"
        />
      </div>
      {children}
    </AppShell>
  );
}
