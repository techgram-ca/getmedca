"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { History, Map, Menu, Package, Route, Settings, X, Banknote } from "lucide-react";
import { Logo, NavProgress, PullToRefresh, RefreshButton, cn } from "@getmed/ui";
import { logout } from "@/lib/actions/auth";
import { ShareLocation } from "@/components/share-location";

/**
 * Three tabs, because three things are the job: what to collect, where it
 * all is, and what order to drive it in. Everything else is occasional and
 * lives behind the menu, where it costs a tap instead of a quarter of the
 * bar a driver uses all day with one thumb.
 */
const TABS = [
  { href: "/", label: "Orders", icon: Package },
  { href: "/map", label: "Map", icon: Map },
  { href: "/route", label: "Route", icon: Route },
  { href: "/collections", label: "Collections", icon: Banknote },
];

const MENU = [
  { href: "/history", label: "Delivery history", icon: History },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({
  driverName,
  loadedAt,
  openCollections = 0,
  children,
}: {
  driverName: string;
  /** When the server last built this page, for the staleness clock. */
  loadedAt: number;
  /** Still in the car, for the badge on the bar. */
  openCollections?: number;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();

  // The shell measures its own chrome and publishes it, so a page that has
  // to fill what is left — the map — works from a number rather than a
  // guess. The same guess was wrong here as in dispatch: it counted on the
  // phone's safe-area insets making up the difference, which they do on an
  // iPhone and do not on Android, where the map came up short.
  const shell = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = shell.current;
    const top = header.current;
    const bottom = bar.current;
    if (!root || !top || !bottom) return;
    const apply = () => {
      root.style.setProperty("--chrome-top", `${top.offsetHeight}px`);
      root.style.setProperty("--chrome-bottom", `${bottom.offsetHeight}px`);
    };
    apply();
    const watch = new ResizeObserver(apply);
    watch.observe(top);
    watch.observe(bottom);
    return () => watch.disconnect();
  }, []);

  // The menu remembers which page it was opened on rather than being closed
  // by an effect, so any navigation closes it — a back swipe included — and
  // the driver never lands on a page hidden behind a sheet.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const close = () => setOpenAt(null);

  // The transition is what knows when the server has answered; the pull
  // indicator spins off its pending flag rather than off the call returning.
  const refresh = () => startTransition(() => router.refresh());

  return (
    <div ref={shell} className="mx-auto flex min-h-dvh max-w-lg flex-col">
      <NavProgress pathname={pathname} />
      {open ? (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-20 cursor-default bg-ink-950/20"
          onClick={close}
        />
      ) : null}

      {/* Header and menu share one sticky box so the menu hangs off the
          header's real bottom edge. It used to be positioned at a hardcoded
          3.5rem, which was wrong on any phone whose notch made the bar
          taller than that. */}
      <div className="sticky top-0 z-30">
        <header ref={header} className="flex items-center justify-between border-b border-ink-200 bg-white/90 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
          <button
            type="button"
            aria-label="Menu"
            aria-expanded={open}
            className="cursor-pointer rounded-lg p-2 text-ink-700 hover:bg-ink-100"
            onClick={() => setOpenAt(open ? null : pathname)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <Logo size="sm" />
          <RefreshButton loadedAt={loadedAt} onRefresh={refresh} tone="dark" />
        </header>

        {open ? (
          <nav aria-label="More" className="border-b border-ink-200 bg-white p-2 shadow-card">
            <p className="px-3 pb-2 pt-1 text-sm font-semibold text-ink-900">{driverName}</p>
            {MENU.map((m) => (
              <Link
                key={m.href}
                href={m.href}
                className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium text-ink-700 no-underline hover:bg-ink-50"
              >
                <m.icon className="size-5 text-ink-400" /> {m.label}
              </Link>
            ))}
            {/* Reachable with no work assigned, which is the case that
                needed it: a driver with nothing to deliver has no map and
                no round, and so had nowhere to say yes. */}
            <ShareLocation />
            <form action={logout}>
              <button
                type="submit"
                className="w-full cursor-pointer rounded-lg px-3 py-3 text-left text-sm font-medium text-danger-500 hover:bg-ink-50"
              >
                Sign out
              </button>
            </form>
          </nav>
        ) : null}
      </div>

      {/* Clears the bottom bar, which is as tall as its own content plus
          whatever the phone reserves under it. */}
      <main className="flex-1 px-4 py-4 pb-[max(var(--chrome-bottom,0px),6rem)]">
        <PullToRefresh onRefresh={refresh} refreshing={refreshing}>{children}</PullToRefresh>
      </main>

      <nav
        ref={bar}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-white pb-[env(safe-area-inset-bottom)]"
        aria-label="Driver app"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4">
          {TABS.map((t) => {
            const active =
              t.href === "/" ? pathname === "/" || pathname.startsWith("/orders") : pathname.startsWith(t.href);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium no-underline transition-soft",
                  active ? "text-brand-700" : "text-ink-500",
                )}
              >
                <span className={cn("relative rounded-full px-5 py-1", active && "bg-brand-50")}>
                  <t.icon className="size-5" />
                  {/* A driver with money in the car should not have to open
                      the tab to find that out. */}
                  {t.href === "/collections" && openCollections > 0 ? (
                    <span className="absolute right-2.5 -top-0.5 min-w-4 rounded-full bg-brand-600 px-1 text-[10px] font-semibold leading-4 text-white">
                      {openCollections > 99 ? "99+" : openCollections}
                    </span>
                  ) : null}
                </span>
                {t.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
