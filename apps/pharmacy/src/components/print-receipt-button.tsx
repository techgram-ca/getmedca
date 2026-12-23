"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { Button, toast } from "@getmed/ui";

/** Only ever one slip frame in the document, however often Print is used. */
const FRAME_ID = "delivery-slip-frame";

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

    // The previous slip's frame is dropped here, at the start of the next
    // print, rather than on a timer after the last one: a timer that fires
    // while the dialog is still open cancels the print in some browsers.
    document.getElementById(FRAME_ID)?.remove();

    const frame = document.createElement("iframe");
    frame.id = FRAME_ID;
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";

    // Nothing below fires if the slip never arrives at all, and a spinner
    // that turns for ever is worse than an error.
    const guard = setTimeout(() => {
      frame.remove();
      setBusy(false);
      toast.error("Could not load the delivery slip");
    }, 20_000);

    frame.onload = () => {
      clearTimeout(guard);
      const w = frame.contentWindow;
      try {
        if (!w) throw new Error("no frame");
        w.addEventListener("afterprint", () => frame.remove(), { once: true });
        w.focus();
        w.print();
      } catch {
        // Printing from a frame is refused or broken: fall back to the slip
        // in its own tab, which prints itself once it has drawn.
        frame.remove();
        if (!window.open(`${url}?auto=1`, "_blank", "noopener")) {
          toast.error("Allow pop-ups for this site to print the slip");
        }
      } finally {
        // Cleared as soon as the print call returns, printed or cancelled,
        // and never left waiting on afterprint: some browsers do not fire
        // it, and a spinner still turning under a dialog the pharmacist has
        // already dismissed is the worse failure. From here the dialog —
        // or the tab — is the feedback.
        setBusy(false);
      }
    };

    frame.onerror = () => {
      clearTimeout(guard);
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
