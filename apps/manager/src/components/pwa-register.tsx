"use client";

import { useEffect } from "react";

/** Registers the service worker, which is what makes push possible at all. */
export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);
  return null;
}
