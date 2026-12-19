import { requireDriver } from "@getmed/core/auth";
import { Card, CardContent } from "@getmed/ui";
import { BackLink } from "@/components/back-link";
import { HomeAddressForm } from "@/components/home-address-form";
import { NotificationSettings } from "@/components/notification-settings";
import { PasswordForm } from "@/components/password-form";
import { logout } from "@/lib/actions/auth";

export default async function SettingsPage() {
  const { driver, session } = await requireDriver();
  return (
    <div className="space-y-4">
      <BackLink href="/" label="Back to orders" className="-mt-1" />
      <h1 className="text-lg font-semibold">Settings</h1>
      <Card><CardContent className="text-sm">
        <p className="font-medium">{driver.name}</p>
        <p className="text-ink-500">{session.email} · {driver.phone}</p>
        <p className="mt-2 text-xs text-ink-400">To change your contact or vehicle details, ask GetMed support.</p>
      </CardContent></Card>
      <Card><CardContent>
        <p className="mb-1 text-sm font-medium">Home address</p>
        <p className="mb-3 text-xs text-ink-500">{driver.home_address_line ?? "Not set"}</p>
        <HomeAddressForm current={driver.home_address_line} />
      </CardContent></Card>
      <Card><CardContent>
        <NotificationSettings vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY} />
      </CardContent></Card>
      <Card><CardContent>
        <p className="mb-3 text-sm font-medium">Change password</p>
        <PasswordForm />
      </CardContent></Card>
      <form action={logout}><button className="w-full rounded-xl border border-ink-200 bg-white py-3 text-sm font-medium text-ink-700">Sign out</button></form>
    </div>
  );
}
