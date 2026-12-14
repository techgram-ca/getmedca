"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { createClient } from "@getmed/db/browser";
import { useAutoRefresh } from "@getmed/ui";

/**
 * Keeps the board current while a dispatcher is looking at it.
 *
 * Unfiltered, because dispatch is the one role whose job is every order:
 * a pharmacy marking something ready, a driver collecting, another
 * dispatcher assigning. The row-level policy added for managers is what
 * makes this deliver anything at all — a browser with no policy on the
 * table gets a subscription that is silently empty.
 *
 * Only the fact of a change is used, never the payload. What is drawn comes
 * from the server render, which reads the narrow dispatch view.
 */
export function LiveDispatch() {
  const router = useRouter();
  const refresh = () => router.refresh();

  useAutoRefresh({ onRefresh: refresh, pollMs: 60_000 });

  useEffect(() => {
    const supabase = createClient();
    // Handing a pharmacy's whole run to one driver is twenty row updates in
    // a second. Without this the board would re-render twenty times for one
    // thing the dispatcher just did.
    let settle: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => router.refresh(), 400);
    };

    const channel = supabase
      .channel("dispatch:orders")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, soon)
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("[live] dispatch channel", status);
        }
      });
    return () => {
      if (settle) clearTimeout(settle);
      void supabase.removeChannel(channel);
    };
  }, [router]);

  return null;
}
