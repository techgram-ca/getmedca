"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { Button, toast } from "@getmed/ui";

/** Only ever one slip frame in the document, however often Print is used. */
const FRAME_ID = "delivery-slip-frame";

/** Long enough for a slow connection, short enough not to spin for ever. */
const GIVE_UP_MS = 20_000;

/**
 * How long to let a cancelled print wind down before starting the next.
 *
 * Printing again the instant the last dialog closed gave a sheet with the
 * browser's own header and footer and nothing in between. Chrome is still
 * tearing down the previous print context, and the new frame is printed
 * before it has rendered into it.
 */
const SETTLE_MS = 250;

/**
 * Off the screen, but a real page in size.
 *
 * It used to be nothing by nothing with visibility:hidden, which is the
 * other half of the blank sheet: a frame with no layout box has nothing to
 * give the printer. Fixed and far to the left is out of sight without being
 * un-rendered, and does not scroll the page it sits in.
 */
const FRAME_STYLE = "position:fixed;left:-10000px;top:0;width:816px;height:1056px;border:0";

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
    const previous = document.getElementById(FRAME_ID);
    previous?.remove();

    const frame = document.createElement("iframe");
    frame.id = FRAME_ID;
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = FRAME_STYLE;

    let done = false;
    const giveUp = (message: string) => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      frame.remove();
      setBusy(false);
      toast.error(message);
    };
    const guard = setTimeout(() => giveUp("Could not load the delivery slip"), GIVE_UP_MS);

    const send = () => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      const w = frame.contentWindow;
      try {
        if (!w) throw new Error("no frame");
        w.addEventListener("afterprint", () => frame.remove(), { once: true });
        w.focus();
        // Chrome blocks here until the dialog is dismissed, so the button has
        // to be back to normal BEFORE the call, not after it — and React has
        // to have painted that, which is what the two frames below buy. Done
        // the obvious way round, the spinner turns under the open dialog for
        // as long as the pharmacist takes to read it.
        setBusy(false);
        requestAnimationFrame(() => requestAnimationFrame(() => w.print()));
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

    // `load` fires when the document arrives, which for a streamed React page
    // is the empty shell — print then and the paper says "Loading…". The slip
    // itself is the signal worth waiting for.
    frame.onload = () => {
      const ready = () => {
        if (done) return;
        if (frame.contentDocument?.querySelector(".slip")) send();
        else setTimeout(ready, 50);
      };
      ready();
    };

    frame.onerror = () => giveUp("Could not load the delivery slip");

    // Straight in when nothing was printing; after a pause when something
    // was, so the last print is finished with before this one starts.
    const begin = () => {
      frame.src = url;
      document.body.appendChild(frame);
    };
    if (previous) setTimeout(begin, SETTLE_MS);
    else begin();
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
