"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Menu, Phone, X } from "lucide-react";
import { businessYear } from "@getmed/core/format";
import { Avatar, Button, PoweredByGetMed, cn } from "@getmed/ui";
import { ActionButton } from "./action-button";

export type ChromePharmacy = {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  phone: string | null;
  offersConsultation: boolean;
};

/**
 * Header for pharmacy-owned pages. Presents the pharmacy as the brand; GetMed
 * appears only as a small "Powered by" credit.
 */
export function PharmacyHeader({
  pharmacy,
  links = [],
  orderHref,
  preview,
}: {
  pharmacy: ChromePharmacy;
  links?: { href: string; label: string }[];
  orderHref?: string;
  /** The page is shown in full, but nothing on it can be acted on — before
   *  launch, or because this pharmacy is unlisted. */
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const href = orderHref ?? `/order/new?pharmacyId=${pharmacy.id}`;
  const home = `/p/${pharmacy.slug}`;

  // The pharmacy's own name goes to the pharmacy's own page — and when that
  // is the page you are already on, back to the top of it rather than a
  // navigation that appears to do nothing. Still a real link, so it can be
  // opened in a new tab and works before the page is interactive.
  const toTop = (e: React.MouseEvent) => {
    if (pathname !== home) return;
    e.preventDefault();
    setOpen(false);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <header className="sticky top-0 z-50 border-b border-ink-200 bg-white/92 backdrop-blur-[16px]">
      <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-6">
        {/* Two destinations, so two links: the pharmacy's mark and name lead
            to the pharmacy, the GetMed credit under them leads to GetMed.
            One cannot be nested inside the other. The logo repeats the name
            link, so it is kept out of the accessibility tree rather than
            read out twice. */}
        <div className="flex min-w-0 items-center gap-3">
          <Link href={home} onClick={toTop} tabIndex={-1} aria-hidden="true" className="shrink-0">
            <Avatar src={pharmacy.logoUrl} name={pharmacy.name} size={40} className="rounded-xl" />
          </Link>
          <span className="min-w-0">
            <Link
              href={home}
              onClick={toTop}
              className="block truncate text-[1.05rem] font-extrabold tracking-tight text-ink-950 no-underline"
            >
              {pharmacy.name}
            </Link>
            <Link href="/" className="hidden no-underline sm:inline-flex" title="GetMed">
              <PoweredByGetMed className="transition-colors hover:text-ink-600" />
            </Link>
          </span>
        </div>

        <nav className="hidden items-center gap-6 md:flex" aria-label="Pharmacy">
          {links.map((l) => (
            <a key={l.href} href={l.href} className="text-sm font-medium text-ink-600 no-underline transition-colors hover:text-ink-950">
              {l.label}
            </a>
          ))}
          {pharmacy.phone ? (
            <a href={`tel:${pharmacy.phone}`} className="flex items-center gap-1.5 text-sm font-semibold text-ink-950 no-underline transition-colors hover:text-brand-700">
              <Phone className="size-4" /> Call
            </a>
          ) : null}
          <ActionButton size="sm" href={href} disabled={preview}>Order prescription</ActionButton>
        </nav>

        <button className="cursor-pointer border-none bg-transparent p-2 text-ink-950 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {open ? (
        <div className="flex flex-col gap-4 border-t border-ink-200 bg-white px-6 py-4 md:hidden animate-fade-in">
          {links.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="text-sm font-medium text-ink-600 no-underline">{l.label}</a>
          ))}
          {pharmacy.phone ? <a href={`tel:${pharmacy.phone}`} className="text-sm font-semibold text-ink-950 no-underline">Call {pharmacy.phone}</a> : null}
          <ActionButton size="sm" className="w-fit" href={href} disabled={preview}>Order prescription</ActionButton>
        </div>
      ) : null}
    </header>
  );
}

export function PharmacyFooter({ pharmacy, address }: { pharmacy: ChromePharmacy; address?: string | null }) {
  return (
    <footer className="border-t border-ink-200 bg-white px-6 py-10">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Avatar src={pharmacy.logoUrl} name={pharmacy.name} size={36} className="rounded-lg" />
          <div>
            <p className="font-extrabold text-ink-950">{pharmacy.name}</p>
            {address ? <p className="text-xs text-ink-500">{address}</p> : null}
          </div>
        </div>
        <div className="flex flex-col gap-1 text-sm text-ink-500 sm:items-end">
          {pharmacy.phone ? <a href={`tel:${pharmacy.phone}`} className="no-underline hover:text-brand-700">{pharmacy.phone}</a> : null}
          <p className="text-xs">© {businessYear()} {pharmacy.name}. All rights reserved.</p>
          <PoweredByGetMed />
        </div>
      </div>
    </footer>
  );
}

/** Mobile action bar pinned to the bottom of pharmacy-owned pages. */
export function StickyOrderBar({ pharmacy, className, orderHref, preview }: { pharmacy: ChromePharmacy; className?: string; orderHref?: string; preview?: boolean }) {
  return (
    <div className={cn("fixed inset-x-0 bottom-0 z-40 border-t border-ink-200 bg-white/95 px-4 py-3 backdrop-blur md:hidden", className)}>
      <div className="flex gap-2">
        <ActionButton className="flex-1" href={orderHref ?? `/order/new?pharmacyId=${pharmacy.id}`} disabled={preview}>Order prescription</ActionButton>
        {pharmacy.offersConsultation ? (
          <ActionButton variant="outline" className="flex-1" href={`/consultation/request?pharmacyId=${pharmacy.id}`} disabled={preview}>Ask a pharmacist</ActionButton>
        ) : null}
      </div>
    </div>
  );
}
