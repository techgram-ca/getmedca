import { NextResponse, type NextRequest } from "next/server";
import { redirectWithSession, signedOutRedirect, updateSession } from "@getmed/db/proxy";

// Fetched by the browser on its own account: the service worker, the
// manifest, and the page the worker falls back to when the network is gone.
// They carry no session, they are the same for everyone, and behind the login
// redirect the app cannot install at all.
const ASSET_PATHS = ["/manifest.webmanifest", "/sw.js", "/offline"];

// Reachable without a session, but still worth looking at one for: a signed-in
// driver who opens /login should not be shown a login form.
const PUBLIC_PATHS = ["/login", "/api/auth"];

function hasAuthCookie(request: NextRequest) {
  return request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
}

function matches(pathname: string, paths: readonly string[]) {
  return paths.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Nothing about these depends on who is asking, so they never need a
  // session refreshed — and refreshing one here is not free. Supabase rotates
  // the refresh token on every use, and the browser fetches the manifest and
  // the service worker alongside the page: three requests spending the same
  // token at once, several times a day, for an answer none of them use.
  if (matches(pathname, ASSET_PATHS)) return NextResponse.next({ request });

  const isPublic = matches(pathname, PUBLIC_PATHS);
  // Public pages for anonymous visitors never touch Supabase (fast + config-independent).
  if (isPublic && !hasAuthCookie(request)) return NextResponse.next({ request });

  const session = await updateSession(request);
  const { response, userId, role } = session;
  if (isPublic) {
    if (userId && role === "driver" && pathname === "/login") {
      return redirectWithSession(session, new URL("/", request.url));
    }
    return response;
  }

  if (!userId || role !== "driver") {
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return signedOutRedirect(session, url, request);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json)$).*)"],
};
