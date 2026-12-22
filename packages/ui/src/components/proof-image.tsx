"use client";

import { useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";

/**
 * One proof photo, with something on screen while it arrives.
 *
 * These are signed links into a private bucket, fetched by the browser after
 * the page has already rendered, so for a second or two there was a white
 * rectangle where the photo goes. On a phone on mobile data that second is
 * several, and a blank box reads as "nothing was captured" rather than
 * "wait" — which is the worst thing it could say, because somebody checking
 * proof of delivery is usually checking whether there is any.
 *
 * It also has to admit defeat. The links expire in minutes, so a tab left
 * open and come back to shows a broken image and no clue that reloading is
 * the fix. Reloading mints a new link, so saying so is the whole remedy.
 */
export function ProofImage({
  src,
  alt,
  className,
  frameClassName,
}: {
  src: string;
  alt: string;
  /** Applied to the image itself: object-cover for a photo, contain for ink. */
  className?: string;
  frameClassName?: string;
}) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  return (
    <div
      className={`relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-ink-200 ${
        state === "ready" ? "" : "bg-ink-50"
      } ${frameClassName ?? ""}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- signed URL from a private bucket, expires in minutes */}
      <img
        src={src}
        alt={alt}
        ref={(el) => {
          // A cached image can finish before React attaches the handlers
          // below, and the spinner would then never come down.
          if (el?.complete) setState(el.naturalWidth > 0 ? "ready" : "failed");
        }}
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        className={`size-full transition-opacity duration-200 ${state === "ready" ? "opacity-100" : "opacity-0"} ${className ?? ""}`}
      />
      {state === "loading" ? (
        <span className="absolute inset-0 grid place-items-center text-ink-400">
          <Loader2 className="size-6 animate-spin" />
          <span className="sr-only">Loading…</span>
        </span>
      ) : null}
      {state === "failed" ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center">
          <ImageOff className="size-5 text-ink-400" />
          <span className="text-xs text-ink-500">Could not be loaded. Reload the page to try again.</span>
        </span>
      ) : null}
    </div>
  );
}
