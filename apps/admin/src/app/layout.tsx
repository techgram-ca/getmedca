import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Toaster } from "@getmed/ui";
import { PwaRegister } from "@/components/pwa-register";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700", "800"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "GetMed Admin", template: "%s · GetMed Admin" },
  manifest: "/manifest.webmanifest",
  // Lets iOS install it to the Home Screen, which is the only way Safari
  // will deliver a push notification at all.
  appleWebApp: { capable: true, statusBarStyle: "default", title: "GetMed Admin" },
  robots: { index: false },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};
export const viewport: Viewport = { themeColor: "#0d1f1c", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-CA" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-screen">{children}<Toaster /><PwaRegister /></body>
    </html>
  );
}
