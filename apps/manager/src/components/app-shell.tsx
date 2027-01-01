"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { Banknote, ClipboardList, Map, Settings, Truck } from "lucide-react";
import { NavProgress, PullToRefresh, RefreshButton, cn } from "@getmed/ui";

const TABS = [
  { href: "/", label: "Tasks", icon: ClipboardList },
  { href: "/map", label: "Map", icon: Map },
  { href: "/drivers", label: "Drivers", icon: Truck },
  { href: "/collections", label: "Collections", icon: Banknote },
];

/**
 * A phone-shaped shell: a fixed header and a thumb-reachable bottom bar.
 *
 * Built for one hand on a phone, because that is where dispatch happens —
 * standing up, between calls, not at a desk.
 */
export function AppShell({
  managerName,
  loadedAt,
  openCollections = 0,
  children,
}: {
  managerName: string;
  /** When the server last built this page, for the staleness clock. */
  loadedAt: number;
  /** How many collections are still open, for the badge on the bar. */
  openCollections?: number;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // The transition is what knows when the server has answered; the pull
  // indicator spins off its pending flag rather than off the call returning.
  const [refreshing, startTransition] = useTransition();
  const refresh = () => startTransition(() => router.refresh());

  // The shell measures its own chrome and publishes it. A page that has to
  // fill what is left — the map — then has an exact number instead of a
  // guess at how tall a header and a bottom bar are. The guess was wrong
  // by the phone's safe-area insets: on an iPhone they happened to make up
  // the difference, and on Android, where they are zero, the map came up
  // short and left a white band under it.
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
    // Re-measured rather than read once: a rotated phone, a longer name
    // wrapping the header onto a second line, a browser bar that hides on
    // scroll — each changes it.
    const watch = new ResizeObserver(apply);
    watch.observe(top);
    watch.observe(bottom);
    return () => watch.disconnect();
  }, []);

  return (
    <div ref={shell} className="flex min-h-dvh flex-col">
      <NavProgress pathname={pathname} />
      <header ref={header} className="sticky top-0 z-20 bg-brand-600 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs/4 text-white/70">GetMed Dispatch</p>
            <p className="truncate font-semibold">{managerName}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <RefreshButton loadedAt={loadedAt} onRefresh={refresh} />
            <Link
              href="/settings"
              aria-label="Settings"
              className="rounded-lg p-2 text-white no-underline hover:bg-white/10"
            >
              <Settings className="size-5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Clears the bottom bar. The floor covers both the first paint,
          before the bar has been measured, and a bar measured short
          because a font or a safe-area inset landed after it. */}
      <main className="flex-1 pb-[max(var(--chrome-bottom,0px),5rem)]">
        <PullToRefresh onRefresh={refresh} refreshing={refreshing}>{children}</PullToRefresh>
      </main>

      <nav
        ref={bar}
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-ink-200 bg-white pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto flex max-w-lg">
          {TABS.map((t) => {
            const active = t.href === "/" ? pathname === "/" : pathname.startsWith(t.href);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-1 flex-col items-center gap-0.5 py-2.5 text-xs font-medium no-underline transition-soft",
                  active ? "text-brand-700" : "text-ink-500",
                )}
              >
                <span className={cn("relative rounded-full px-5 py-1", active && "bg-brand-50")}>
                  <t.icon className="size-5" />
                  {/* The count sits on the icon rather than in the label so
                      that a two-digit number cannot widen the tab and push
                      the row onto a second line. */}
                  {t.href === "/collections" && openCollections > 0 ? (
                    <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-brand-600 px-1 text-[10px] font-semibold leading-4 text-white">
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
