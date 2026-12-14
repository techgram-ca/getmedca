"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { createClient } from "@getmed/db/browser";
import { useAutoRefresh } from "@getmed/ui";

/**
 * Keeps the round current while the app is open.
 *
 * A live query on this driver's own orders, which is enough for work
 * arriving: an assignment sets assigned_driver_id to them, the row starts
 * matching, the page refetches and the delivery appears in Tasks.
 *
 * It is NOT enough for work leaving. The same column is what the filter and
 * the row-level policy both key on, so a delivery moved to somebody else
 * stops being visible to this driver in the same instant it changes — there
 * is no event to receive. That one travels as a push, which the service
 * worker forwards to this page; useAutoRefresh is listening for it.
 *
 * Nothing is announced here. The driver already gets a notification for an
 * assignment, and a toast on top of it is the same news twice.
 */
export function LiveDeliveries({ driverId }: { driverId: string }) {
  const router = useRouter();
  const refresh = () => router.refresh();

  // Focus, forwarded pushes, and a slow backstop in case the socket died
  // without saying so — which on a phone it eventually does.
  useAutoRefresh({ onRefresh: refresh, pollMs: 120_000 });

  useEffect(() => {
    const supabase = createClient();
    // Collecting five bags at one counter is five row updates and one event
    // worth reacting to. A short trailing wait collapses the burst into a
    // single refetch.
    let settle: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => router.refresh(), 400);
    };

    const channel = supabase
      .channel(`driver:${driverId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders", filter: `assigned_driver_id=eq.${driverId}` },
        soon,
      )
      .subscribe((status) => {
        // Not fatal: focus, push and the backstop poll all still work. Worth
        // a line in the console so a dead socket is findable.
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("[live] deliveries channel", status);
        }
      });
    return () => {
      if (settle) clearTimeout(settle);
      void supabase.removeChannel(channel);
    };
  }, [driverId, router]);

  return null;
}
