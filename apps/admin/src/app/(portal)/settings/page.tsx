import { requireAdmin } from "@getmed/core/auth";
import { pushHealth, recentPushes } from "@getmed/core/notifications";
import { getPlatformSettings } from "@getmed/core/settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@getmed/ui";
import { PushAttempts } from "@/components/push-attempts";
import { PushHealthPanel } from "@/components/push-health";
import { LaunchForm, PasswordForm, PlatformSettingsForm } from "@/components/settings-forms";

export default async function SettingsPage() {
  const { db, session } = await requireAdmin();
  const [s, health, attempts] = await Promise.all([
    getPlatformSettings(db),
    pushHealth(db, session.userId),
    recentPushes(db),
  ]);
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Settings" />
      <Card>
        <CardHeader>
          <CardTitle>Launch</CardTitle>
          <CardDescription>Whether the patient site is open for business. Pharmacy and admin portals are unaffected.</CardDescription>
        </CardHeader>
        <CardContent><LaunchForm launchedAt={s.launched_at} message={s.launch_message} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Platform settings</CardTitle><CardDescription>Applied at query time — no reprocessing needed. Delivery prices live on the Pricing page.</CardDescription></CardHeader>
        <CardContent><PlatformSettingsForm
          searchResultLimit={Number(s.search_result_limit)}
          slaMinutes={s.sla_minutes}
          routePickupMinutes={Number(s.route_pickup_minutes)}
          routeDeliveryMinutes={Number(s.route_delivery_minutes)}
        /></CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Phone notifications</CardTitle>
          <CardDescription>What has to be true for a notification to reach a phone, and a way to prove it does.</CardDescription>
        </CardHeader>
        <CardContent><PushHealthPanel health={health} /></CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recent notifications</CardTitle>
          <CardDescription>
            Every push the platform has tried to send, newest first, with the reason when nothing arrived. An event
            missing from this list was never attempted — which is a different problem from one that was.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto"><PushAttempts attempts={attempts} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Admin account</CardTitle><CardDescription>Signed in as {session.email}. Single admin user.</CardDescription></CardHeader>
        <CardContent><PasswordForm /></CardContent>
      </Card>
    </div>
  );
}
