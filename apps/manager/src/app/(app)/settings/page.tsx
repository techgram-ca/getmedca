import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireManager } from "@getmed/core/auth";
import { Button, Card, CardContent } from "@getmed/ui";
import { NotificationSettings } from "@/components/notification-settings";
import { PasswordForm } from "@/components/password-form";
import { logout } from "@/lib/actions/auth";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { manager, session } = await requireManager();
  return (
    <div className="space-y-4 p-3">
      <Button asChild size="sm" variant="ghost" className="-ml-2">
        <Link href="/"><ArrowLeft /> Back to the board</Link>
      </Button>
      <h1 className="text-lg font-semibold text-ink-950">Settings</h1>

      <Card><CardContent className="text-sm">
        <p className="font-medium">{manager.name}</p>
        <p className="text-ink-500">{session.email} · {manager.phone}</p>
        <p className="mt-2 text-xs text-ink-400">To change your name, email or phone, ask an admin.</p>
      </CardContent></Card>

      <Card><CardContent>
        <NotificationSettings vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY} />
      </CardContent></Card>

      <Card><CardContent>
        <p className="mb-1 text-sm font-medium">Change password</p>
        {/* The reason this page exists: an admin reset hands over a
            generated password, and nobody should have to keep typing it. */}
        <p className="mb-3 text-xs text-ink-500">
          If an admin reset your password, set one of your own here.
        </p>
        <PasswordForm />
      </CardContent></Card>

      <form action={logout}>
        <button className="w-full cursor-pointer rounded-xl border border-ink-200 bg-white py-3 text-sm font-medium text-ink-700">
          Sign out
        </button>
      </form>
    </div>
  );
}
