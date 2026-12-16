import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Toaster } from "@getmed/ui";
import { PwaRegister } from "@/components/pwa-register";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700", "800"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "GetMed Manager", template: "%s · GetMed Manager" },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "GetMed Manager" },
  robots: { index: false },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};
/**
 * Fixed at 1:1. A phone held in one hand while carrying a bag pinches by
 * accident constantly, and a page left zoomed in hides the button the driver
 * is reaching for. iOS honours this in an installed app, which is how this
 * one is used; in a browser tab it is a request rather than a rule.
 *
 * It does not stop the other kind of zoom — iOS enlarges the page itself
 * when a field under 16px takes focus, which is why the inputs in
 * @getmed/ui are 16px at phone widths.
 */
export const viewport: Viewport = {
  themeColor: "#0f7a73",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-screen touch-manipulation overflow-x-hidden bg-ink-50">{children}<Toaster /><PwaRegister /></body>
    </html>
  );
}
