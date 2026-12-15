"use client";

import { PushDevicePanel, subscribeThisDevice } from "@getmed/ui";
import { savePushSubscription, sendTestPush } from "@/lib/actions/orders";

/** Somewhere to go when the phone has stopped buzzing. */
export function NotificationSettings({ vapidKey }: { vapidKey?: string }) {
  return (
    <PushDevicePanel
      vapidKey={vapidKey}
      enable={() => subscribeThisDevice(vapidKey!, savePushSubscription)}
      test={sendTestPush}
    />
  );
}
