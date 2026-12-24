/**
 * Whether this driver has already let the app see where they are.
 *
 * Remembered on the phone because the browser will not answer honestly.
 * The Permissions API is supposed to say, without prompting, whether
 * location is allowed — and on iOS it reports "prompt" for a permission
 * the driver has already granted, until something on the page calls the
 * Geolocation API again. It reports "prompt" for a denied one too.
 *
 * That is why dispatch only ever saw a driver move while the map was open:
 * the map calls the API, which flips the answer to "granted", and the
 * beacon's next check believed it. A driver with no deliveries has no map
 * to open, so their pin simply stopped where it was.
 *
 * So the one thing the browser cannot lie about is recorded instead: a
 * position actually arrived, which means permission was actually given.
 * Anywhere that successfully reads a position says so here, and the beacon
 * trusts that over the API. A refusal clears it again.
 *
 * It is per-phone, not per-account: it describes a grant made in this
 * browser, which is exactly what it is used for.
 */
const KEY = "getmed.driver.locationAllowed";

// Read through a store as well as directly, so the menu can say "dispatch
// can see you" the moment the beacon records a grant, without a reload.
let watchers: (() => void)[] = [];
const announce = () => {
  for (const w of watchers) w();
};

export function watchLocationAllowed(fn: () => void): () => void {
  watchers = [...watchers, fn];
  return () => {
    watchers = watchers.filter((w) => w !== fn);
  };
}

/** The snapshot, as a string so it compares by value. */
export function readLocationAllowed(): string {
  return locationWasAllowed() ? "1" : "";
}

export function rememberLocationAllowed(): void {
  try {
    if (window.localStorage.getItem(KEY) === "1") return;
    window.localStorage.setItem(KEY, "1");
  } catch {
    // Storage turned off. The beacon falls back to the Permissions API,
    // which is where this started.
  }
  announce();
}

export function forgetLocationAllowed(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // See above.
  }
  announce();
}

export function locationWasAllowed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** A refusal, as opposed to a phone that simply cannot get a fix right now. */
export function wasRefused(err: GeolocationPositionError): boolean {
  return err.code === err.PERMISSION_DENIED;
}
