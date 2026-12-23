"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { Button, toast } from "@getmed/ui";

/**
 * Prints the delivery slip without leaving the orders list.
 *
 * The slip is rendered into a hidden frame and printed from there, so the
 * pharmacist stays where they are: no new tab to close, nothing for a popup
 * blocker to catch, and no PDF in the downloads folder to find and then
 * delete. The browser's own dialog still opens — a web page cannot put ink
 * on paper by itself, and no amount of work here would change that.
 *
 * The slip is fetched rather than built from the row because the row does
 * not have it. The orders list selects a deliberately narrow set of columns,
 * and widening it so a thousand rows each carry an address and four handling
 * flags, to print one of them, is the wrong trade.
 */
export function PrintReceiptButton({ orderId }: { orderId: string }) {
  const [busy, setBusy] = useState(false);
  const url = `/print/orders/${orderId}`;

  const print = () => {
    setBusy(true);
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      setBusy(false);
      // Left until after the dialog closes: removing the frame while it is
      // open cancels the print in some browsers.
      setTimeout(() => frame.remove(), 1000);
    };

    frame.onload = () => {
      try {
        const w = frame.contentWindow;
        if (!w) throw new Error("no frame");
        w.addEventListener("afterprint", done, { once: true });
        w.focus();
        w.print();
        // Chrome blocks here until the dialog closes; Safari does not, and
        // does not always fire afterprint either.
        setTimeout(done, 1500);
      } catch {
        // Printing from a frame is refused or broken: fall back to the slip
        // in its own tab, which prints itself once it has drawn.
        frame.remove();
        setBusy(false);
        if (!window.open(`${url}?auto=1`, "_blank", "noopener")) {
          toast.error("Allow pop-ups for this site to print the slip");
        }
      }
    };

    frame.onerror = () => {
      frame.remove();
      setBusy(false);
      toast.error("Could not load the delivery slip");
    };

    frame.src = url;
    document.body.appendChild(frame);
  };

  return (
    <Button
      size="sm"
      variant="outline"
      loading={busy}
      onClick={print}
      aria-label="Print the delivery slip"
      title="Print the delivery slip"
    >
      <Printer /> Print
    </Button>
  );
}
