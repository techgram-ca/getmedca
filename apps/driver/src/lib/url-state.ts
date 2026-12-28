"use client";

import { useSyncExternalStore } from "react";

/**
 * A view choice kept in the address bar, so the browser restores it.
 *
 * The board's tab and the map's filters are not navigations — a dispatcher
 * pressing Assigned wants the parcels they already have, not a round trip
 * to the server — but they are the thing a swipe back should bring them
 * back to. So the value is written with the history API, which updates the
 * address bar and nothing else.
 *
 * Read through a store rather than from a prop for a reason worth keeping.
 * `history.replaceState` changes the address bar but not the router's own
 * idea of where it is, so when the router restores a page from its cache it
 * serves the render it made for whatever URL it last really navigated to.
 * Taking the value from a prop meant the board came back on the tab the
 * server had rendered, which could be two choices old. Reading the live URL
 * at render time cannot go stale that way.
 */
let watchers: (() => void)[] = [];

const subscribe = (fn: () => void) => {
  watchers = [...watchers, fn];
  // Both halves matter: popstate is the swipe back, and the announcement is
  // this tab's own writes, which fire no event of their own.
  window.addEventListener("popstate", fn);
  return () => {
    watchers = watchers.filter((w) => w !== fn);
    window.removeEventListener("popstate", fn);
  };
};

const read = (key: string) => {
  try {
    return new URLSearchParams(window.location.search).get(key) ?? "";
  } catch {
    return "";
  }
};

/** Reads the live URL, falling back to what the server rendered with. */
export function useUrlParam(key: string, serverValue: string): string {
  return useSyncExternalStore(
    subscribe,
    () => read(key),
    () => serverValue,
  );
}

export function setUrlParam(key: string, value: string): void {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url);
  for (const w of watchers) w();
}
