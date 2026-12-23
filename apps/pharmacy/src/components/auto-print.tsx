"use client";

import { useEffect } from "react";

/**
 * Opens the print dialog once the slip has drawn.
 *
 * Only used on the fallback path, where the slip was opened in its own tab
 * because printing it from a hidden frame did not work. On the ordinary
 * path the list page drives the print and this is not rendered, so the
 * dialog never appears twice.
 */
export function AutoPrint() {
  useEffect(() => {
    const t = setTimeout(() => window.print(), 150);
    return () => clearTimeout(t);
  }, []);
  return null;
}
