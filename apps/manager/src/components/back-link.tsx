import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Button, cn } from "@getmed/ui";

/**
 * The way back out of a screen that is not a tab.
 *
 * Deliberately a link to a named page and not `router.back()`: these are
 * reached from a push notification as often as from a list, and a phone that
 * opened the app here has no history to go back to.
 *
 * It lives in the app and not in @getmed/ui because the package has no Next
 * dependency on purpose, and this is a `next/link` or it is a page reload.
 */
export function BackLink({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <Button asChild variant="ghost" size="sm" className={cn("-ml-2", className)}>
      <Link href={href}>
        <ChevronLeft /> {label}
      </Link>
    </Button>
  );
}
