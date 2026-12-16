import { NextResponse, type NextRequest } from "next/server";
import { redirectWithSession, updateSession } from "@getmed/db/proxy";

// The service worker, the manifest and the page it falls back to are
// fetched by the browser with no session of their own: behind the login
// redirect, the app cannot install and push never registers.
const PUBLIC_PATHS = ["/login", "/api/auth", "/manifest.webmanifest", "/sw.js", "/offline"];

function hasAuthCookie(request: NextRequest) {
  return request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
  // Public pages for anonymous visitors never touch Supabase (fast + config-independent).
  if (isPublic && !hasAuthCookie(request)) return NextResponse.next({ request });

  const session = await updateSession(request);
  const { response, userId, role } = session;
  if (isPublic) {
    if (userId && role === "admin" && pathname === "/login") {
      return redirectWithSession(session, new URL("/", request.url));
    }
    return response;
  }

  if (!userId || role !== "admin") {
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return redirectWithSession(session, url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json)$).*)"],
};
