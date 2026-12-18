import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "../database.types";
import { supabasePublishableKey, supabaseUrl } from "./env";

export type SessionInfo = {
  response: NextResponse;
  userId: string | null;
  role: Database["public"]["Enums"]["user_role"] | null;
  /**
   * Why there is no user, when there is none.
   *
   * "signed-out" is a fact about the visitor: the auth service was asked and
   * said no. "unavailable" is a fact about us — misconfigured, unreachable,
   * failing — and the two must not be treated alike. Both send the visitor to
   * the login page, but only the first is grounds for throwing their cookies
   * away, because doing that during a Supabase outage would sign out everyone
   * who happened to load a page while it lasted.
   */
  reason: "signed-in" | "signed-out" | "unavailable";
};

/** The Supabase session cookies, including the numbered chunks of a long one. */
function authCookieNames(request: NextRequest): string[] {
  return request.cookies
    .getAll()
    .map((c) => c.name)
    .filter((name) => name.startsWith("sb-") && name.includes("auth-token"));
}

/**
 * Expires the Supabase cookies the request arrived with.
 *
 * Used when the auth service has said the token is dead. Leaving it in the
 * jar is what lets a spent refresh token come back: Supabase honours a
 * rotated token for a few seconds after retiring it, so the same cookie can
 * fail on one request and succeed on the next, and a proxy that answers each
 * one on its own merits will bounce the visitor between two pages until the
 * browser gives up. Safari says "Load cannot follow more than 20
 * redirections"; the visitor sees a dead app a minute into a shift.
 */
export function clearAuthCookies(response: NextResponse, request: NextRequest): boolean {
  const names = authCookieNames(request);
  for (const name of names) response.cookies.set(name, "", { path: "/", maxAge: 0 });
  return names.length > 0;
}

/**
 * Refreshes the Supabase session cookie on every request (used from each app's
 * proxy.ts) and returns the caller's role for route protection.
 */
export async function updateSession(request: NextRequest): Promise<SessionInfo> {
  let response = NextResponse.next({ request });

  const url = supabaseUrl();
  const anonKey = supabasePublishableKey();
  if (!url || !anonKey) {
    // Misconfigured deployment: treat the visitor as signed out instead of
    // failing every request with a 500, so login pages still render.
    console.error("[auth] NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are not set; redeploy after adding them.");
    return { response, userId: null, role: null, reason: "unavailable" };
  }

  const supabase = createServerClient<Database>(
    url,
    anonKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  try {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (!user) {
      // A 4xx is the auth service answering: the token is dead, or there was
      // never one. A 5xx or a transport failure is it not answering at all,
      // and that is not the visitor's fault.
      const status = (error as { status?: number } | null | undefined)?.status;
      const answered = !error || (typeof status === "number" && status >= 400 && status < 500);
      return { response, userId: null, role: null, reason: answered ? "signed-out" : "unavailable" };
    }

    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    return { response, userId: user.id, role: profile?.role ?? null, reason: "signed-in" };
  } catch (err) {
    // Network/auth-service failure: fail closed (signed out) rather than 500.
    console.error("[auth] session refresh failed", err instanceof Error ? err.message : err);
    return { response, userId: null, role: null, reason: "unavailable" };
  }
}

/**
 * A redirect that keeps the session `updateSession` just refreshed.
 *
 * This is not a detail. Supabase rotates the refresh token every time it is
 * used and invalidates the old one, and `updateSession` puts the new pair on
 * the response it returns. A proxy that answers with a redirect built from
 * scratch throws those cookies away: the browser keeps the refresh token the
 * server has already spent, the next request cannot refresh with it, and the
 * visitor is bounced to the login page — where, inside Supabase's few-second
 * reuse window, the same stale token works again, so they are bounced back.
 *
 * That cycle is two hops long and ends with "too many redirects". It only
 * starts when an access token expires, which is why it looks random: an hour
 * into a shift, mid-delivery, for no reason anyone can point at.
 */
export function redirectWithSession(session: SessionInfo, url: URL): NextResponse {
  const redirect = NextResponse.redirect(url);
  for (const cookie of session.response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

/**
 * The redirect to the login page for a visitor who is not signed in.
 *
 * Keeps whatever `updateSession` refreshed, and — only when the auth service
 * actually said the session is gone — expires the cookies it arrived with, so
 * the next request cannot present the same dead token and be let through.
 * A wrong role is not that: those cookies are a valid session for somebody,
 * just not for this app.
 */
export function signedOutRedirect(session: SessionInfo, url: URL, request: NextRequest): NextResponse {
  const redirect = redirectWithSession(session, url);
  if (session.reason === "signed-out" && clearAuthCookies(redirect, request)) {
    // Worth a line: the visitor had a session cookie and it turned out to be
    // dead, which is the one case where "sent to the login page" is a symptom
    // rather than the normal handling of an anonymous visit.
    console.warn(`[auth] stale session cookie cleared at ${request.nextUrl.pathname}`);
  }
  return redirect;
}
