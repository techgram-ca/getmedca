import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest, NextResponse } from "next/server";
import { clearAuthCookies, signedOutRedirect, type SessionInfo } from "./proxy";

/**
 * These cover one bug, which has now arrived twice by different routes: a
 * visitor bounced between / and /login until the browser gives up ("Load
 * cannot follow more than 20 redirections"). It takes a refresh token that
 * Supabase has already retired but still honours for a few seconds, so the
 * same cookie fails on one request and succeeds on the next. Expiring it on
 * the way to the login page is what makes the second hop impossible.
 */

const LOGIN = new URL("https://manager.getmed.ca/login");

function requestWith(cookies: Record<string, string>, path = "/orders") {
  const request = new NextRequest(new URL(`https://manager.getmed.ca${path}`));
  for (const [name, value] of Object.entries(cookies)) request.cookies.set(name, value);
  return request;
}

function session(reason: SessionInfo["reason"], user: Partial<SessionInfo> = {}): SessionInfo {
  return { response: NextResponse.next(), userId: null, role: null, reason, ...user };
}

/** The names a response expires, which is a cookie set empty with maxAge 0. */
function expiredNames(response: NextResponse): string[] {
  return response.cookies
    .getAll()
    .filter((c) => c.value === "" && c.maxAge === 0)
    .map((c) => c.name)
    .sort();
}

// A long session cookie is split across numbered chunks, and half a token is
// no better than a whole stale one.
const SPENT = {
  "sb-abc-auth-token.0": "part-one",
  "sb-abc-auth-token.1": "part-two",
  "cart-preference": "keep-me",
};

test("a session the auth service says is gone is expired, chunks and all", () => {
  const response = signedOutRedirect(session("signed-out"), LOGIN, requestWith(SPENT));
  assert.deepEqual(expiredNames(response), ["sb-abc-auth-token.0", "sb-abc-auth-token.1"]);
  assert.equal(response.headers.get("location"), LOGIN.toString());
});

test("cookies that are not Supabase's are left alone", () => {
  const response = signedOutRedirect(session("signed-out"), LOGIN, requestWith(SPENT));
  assert.equal(response.cookies.get("cart-preference"), undefined);
});

test("an auth service that did not answer does not sign anybody out", () => {
  // Clearing here would turn a Supabase blip into a mass logout of everyone
  // who happened to load a page while it lasted.
  const response = signedOutRedirect(session("unavailable"), LOGIN, requestWith(SPENT));
  assert.deepEqual(expiredNames(response), []);
  assert.equal(response.headers.get("location"), LOGIN.toString());
});

test("a signed-in visitor with the wrong role keeps their session", () => {
  // A driver who opens the manager app is signed in, just not here.
  const driver = session("signed-in", { userId: "user-1", role: "driver" });
  assert.deepEqual(expiredNames(signedOutRedirect(driver, LOGIN, requestWith(SPENT))), []);
});

test("clearAuthCookies says whether there was anything to clear", () => {
  assert.equal(clearAuthCookies(NextResponse.next(), requestWith({})), false);
  assert.equal(clearAuthCookies(NextResponse.next(), requestWith(SPENT)), true);
});
