import { OfflineRetry } from "@getmed/ui";

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-semibold">You&apos;re offline</h1>
      <p className="mt-2 max-w-sm text-sm text-ink-600">Admin pages are read straight from the server, so there is nothing saved to show you here.</p>
      <OfflineRetry className="mt-5" />
    </div>
  );
}
