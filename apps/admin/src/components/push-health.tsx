"use client";

import { useState, useTransition } from "react";
import { BellRing, Check, TriangleAlert, X } from "lucide-react";
import type { PushHealth } from "@getmed/core/notifications";
import { Alert, Badge, Button, toast } from "@getmed/ui";
import { sendTestPush } from "@/lib/actions/push";

function Line({ ok, label, value, note }: { ok: boolean; label: string; value: string; note?: string }) {
  return (
    <div className="flex items-start gap-2.5 py-1.5">
      {ok ? <Check className="mt-0.5 size-4 shrink-0 text-success-500" /> : <X className="mt-0.5 size-4 shrink-0 text-danger-500" />}
      <div className="min-w-0 flex-1">
        <span className="text-sm text-ink-700">{label}</span>
        <span className="ml-2 text-sm font-medium text-ink-950">{value}</span>
        {note ? <p className="mt-0.5 text-xs text-ink-500">{note}</p> : null}
      </div>
    </div>
  );
}

/**
 * The four things that each have to be true for a phone to buzz.
 *
 * Listed separately because they fail separately, and because the single
 * most common one — nobody has tapped Enable on the device they are holding
 * — looks from the server exactly like a broken deployment.
 */
export function PushHealthPanel({ health }: { health: PushHealth }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const vapidOk = health.vapid.state === "ok";
  const storeOk = health.store.state === "ok";

  return (
    <div>
      <div className="divide-y divide-ink-100">
        <Line
          ok={vapidOk}
          label="Server keys"
          value={health.vapid.state === "ok" ? "configured" : health.vapid.state === "missing" ? "not set" : "rejected"}
          note={
            health.vapid.state === "missing"
              ? "Set NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT on this project, then redeploy. Nothing can be sent without them."
              : health.vapid.detail ?? (health.vapid.subject ? `Replies to ${health.vapid.subject}` : undefined)
          }
        />
        <Line
          ok={storeOk}
          label="Subscription store"
          value={storeOk ? "readable" : "unavailable"}
          note={storeOk ? undefined : `${health.store.detail ?? "could not be read"} — migration 0029 may not have run on this database.`}
        />
        <Line
          ok={health.devices.mine > 0}
          label="This account"
          value={`${health.devices.mine} device${health.devices.mine === 1 ? "" : "s"}`}
          note={health.devices.mine === 0 ? "Open this app from your Home Screen and tap Enable on the notifications banner." : undefined}
        />
        <Line
          ok={health.devices.managers > 0 || health.people.managers === 0}
          label="Managers"
          value={
            health.people.managers === 0
              ? "none yet"
              : `${health.devices.managers} device${health.devices.managers === 1 ? "" : "s"} across ${health.people.managers} account${health.people.managers === 1 ? "" : "s"}`
          }
          note={
            health.people.managers > 0 && health.devices.managers === 0
              ? "No manager has enabled notifications, so nothing about a new order or a status change reaches dispatch."
              : undefined
          }
        />
        <Line
          ok={health.devices.drivers > 0 && health.people.driversWithAccounts === health.people.driversActive}
          label="Drivers"
          value={`${health.devices.drivers} device${health.devices.drivers === 1 ? "" : "s"} across ${health.people.driversWithAccounts} of ${health.people.driversActive} active driver${health.people.driversActive === 1 ? "" : "s"}`}
          note={
            // Two different problems that look the same from a quiet phone.
            health.people.driversActive > health.people.driversWithAccounts
              ? `${health.people.driversActive - health.people.driversWithAccounts} active driver${health.people.driversActive - health.people.driversWithAccounts === 1 ? " has" : "s have"} no sign-in, so nothing can ever be sent to them — whatever they tap on their phone. An admin links the account on the driver's page.`
              : health.devices.drivers === 0
                ? "No driver has enabled notifications, so an assignment cannot reach a phone."
                : undefined
          }
        />
      </div>

      {!vapidOk || !storeOk ? (
        <Alert tone="warning" className="mt-3">
          Nothing will be delivered to anyone until the rows above are green. These are deployment settings, not
          per-device ones — tapping Enable on a phone cannot fix them.
        </Alert>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          loading={pending}
          loadingText="Sending…"
          onClick={() =>
            start(async () => {
              const r = await sendTestPush();
              setResult(r);
              if (r.ok) toast.success("Test sent");
              else toast.error("Nothing was delivered");
            })
          }
        >
          <BellRing /> Send a test to this account
        </Button>
        {health.devices.admins > 0 ? (
          <Badge tone="neutral">{health.devices.admins} admin device{health.devices.admins === 1 ? "" : "s"} registered</Badge>
        ) : null}
      </div>

      {result ? (
        <div className={`mt-3 flex items-start gap-2.5 rounded-lg border p-3 text-sm ${result.ok ? "border-success-500/30 bg-success-100/50" : "border-danger-500/30 bg-danger-100/40"}`}>
          {result.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success-500" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger-500" />}
          <span className="min-w-0">{result.message}</span>
        </div>
      ) : null}
    </div>
  );
}
