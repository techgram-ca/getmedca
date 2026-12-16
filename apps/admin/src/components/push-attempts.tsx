"use client";

import { Check, X } from "lucide-react";
import { formatDate } from "@getmed/core/format";
import type { PushAttempt } from "@getmed/core/notifications";
import { EmptyState, Table, TBody, TD, TH, THead, TR } from "@getmed/ui";

/**
 * What was actually sent, and what became of it.
 *
 * The health panel above says everything is configured. This says whether a
 * particular notification was ever attempted — which is the difference
 * between "the keys are wrong" and "that code path never ran", and the two
 * are indistinguishable from a phone that simply stays quiet.
 */
export function PushAttempts({ attempts }: { attempts: PushAttempt[] }) {
  if (attempts.length === 0) {
    return (
      <EmptyState
        icon={<Check />}
        title="Nothing sent yet"
        description="Every notification the platform tries to send appears here, with the reason when nothing arrives."
      />
    );
  }
  return (
    <Table>
      <THead>
        <TR><TH>When</TH><TH>Event</TH><TH>To</TH><TH>Found</TH><TH>Sent</TH><TH>Why not</TH></TR>
      </THead>
      <TBody>
        {attempts.map((a, i) => (
          <TR key={`${a.created_at}-${i}`}>
            <TD className="whitespace-nowrap text-ink-500">{formatDate(a.created_at)}</TD>
            <TD className="font-mono text-xs">{a.event}</TD>
            <TD>{a.audience}</TD>
            {/* Accounts, then devices. Zero accounts means the lookup found
                nobody — a driver with no sign-in, or no active managers.
                Accounts but no devices means nobody has tapped Enable. */}
            <TD className="whitespace-nowrap text-ink-600">
              {a.recipients} {a.recipients === 1 ? "account" : "accounts"} · {a.devices}{" "}
              {a.devices === 1 ? "device" : "devices"}
            </TD>
            <TD>
              {a.delivered > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-green-900"><Check className="size-3.5" /> {a.delivered}</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-danger-500"><X className="size-3.5" /> 0</span>
              )}
            </TD>
            <TD className="max-w-xs truncate text-xs text-ink-500" title={a.detail ?? undefined}>
              {a.failure ? `${a.failure}${a.detail ? ` — ${a.detail}` : ""}` : ""}
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
