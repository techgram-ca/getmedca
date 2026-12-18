import * as React from "react";
import { cn } from "../lib/cn";

/**
 * Drawn here rather than imported.
 *
 * lucide-react carried brand glyphs once and does not any more — version 1
 * ships none, so `Instagram` and `Facebook` are simply not exported. These
 * are the same outline shapes in the same 24-unit grid and stroke weight as
 * every other icon in the app, so they sit in a row with them.
 */
const ICON = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden {...ICON}>
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden {...ICON}>
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
    </svg>
  );
}

/**
 * Where GetMed is, off GetMed.
 *
 * One definition rather than a pair of hrefs copied into each app's footer:
 * a social account that moves or is renamed should be changed once, and two
 * footers that disagree about where to find us is the kind of thing nobody
 * notices for a year.
 */
export const SOCIALS = [
  { label: "Instagram", href: "https://www.instagram.com/getmed.ca", Icon: InstagramIcon },
  { label: "Facebook", href: "https://www.facebook.com/getmed.ca", Icon: FacebookIcon },
] as const;

/**
 * The accessible name is the network's name, not "social media": a screen
 * reader reading a row of links wants to know which one it is on.
 */
export function SocialLinks({ className }: { className?: string }) {
  return (
    <ul className={cn("flex list-none items-center gap-2", className)}>
      {SOCIALS.map(({ label, href, Icon }) => (
        <li key={href}>
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`GetMed on ${label}`}
            title={label}
            className="grid size-9 place-items-center rounded-full border border-ink-200 bg-white text-ink-500 no-underline transition-soft hover:border-brand-600 hover:text-brand-700"
          >
            <Icon className="size-4" />
          </a>
        </li>
      ))}
    </ul>
  );
}
