import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@getmed/ui", "@getmed/core", "@getmed/db"],
  reactStrictMode: true,
  poweredByHeader: false,
  images: { remotePatterns: [{ protocol: "https", hostname: "**.supabase.co" }] },
  headers: async () => [
    // The delivery slip is printed from a hidden frame on the orders list,
    // which the blanket DENY below forbids. frame-ancestors 'self' allows
    // exactly that and nothing else — the spec has browsers ignore
    // X-Frame-Options when a CSP names frame-ancestors, so the two do not
    // have to be reconciled. Scoped to the print routes: every other page
    // of this app stays unframeable by anyone, including us.
    {
      source: "/print/:path*",
      headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }],
    },
    {
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=()" },
      ],
    },
  ],
};

export default nextConfig;
