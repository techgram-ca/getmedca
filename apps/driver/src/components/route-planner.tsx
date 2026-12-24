"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ArrowRight, Check, Crosshair, House, LocateFixed, MapPin, Package, Trash2, Undo2, X } from "lucide-react";
import {
  AddressAutocomplete, Alert, Badge, Button, Dialog, DialogContent, toast, type AddressValue,
} from "@getmed/ui";
import { BUSINESS_ZONE } from "@getmed/core/format";
import { clearRouteAction, optimize, setHomeAddress } from "@/lib/actions/route";
import { rememberLocationAllowed } from "@/lib/location-allowed";

export type PlanItemProps = {
  stopKey: string;
  kind: "pickup" | "delivery";
  label: string;
  addressLine: string | null;
  parcelCount: number;
  bagNumber: number | null;
  pharmacyName: string | null;
  pharmacyId: string;
  status: string | null;
  excluded: boolean;
  isNew: boolean;
};

type Step = "locating" | "end" | "pick" | "excluded";
type EndChoice = { label: string | null; lat: number | null; lng: number | null } | null;
type Result = { ok: boolean; error?: string };

/**
 * The questions that decide the route, asked before it is ordered.
 *
 * The route used to be ordered by a button and then argued with afterwards:
 * a cross on every stop, a dialog asking why, and a link that assumed what
 * the answer meant. Everything is settled here first, which is why no stop
 * in the list has a cross.
 *
 * The order of the questions is the order the answers matter in. Where the
 * driver is standing decides every leg after it. Where they finish decides
 * the ordering of everything before it. What is in the route has to be
 * settled before anything can be ordered at all.
 */
export function RoutePlanner(props: {
  open: boolean;
  onClose: () => void;
  items: PlanItemProps[];
  endLabel: string | null;
  endLat: number | null;
  endLng: number | null;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  /** A route already exists, so only what arrived since is asked about. */
  replanning: boolean;
}) {
  // Mounted only while it is open, so every answer starts from the server's
  // current list rather than from whatever the last run left behind.
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      {props.open ? <PlannerBody {...props} /> : null}
    </Dialog>
  );
}

function PlannerBody({
  onClose, items, endLabel, endLat, endLng, homeLabel, homeLat, homeLng, replanning,
}: {
  onClose: () => void;
  items: PlanItemProps[];
  endLabel: string | null;
  endLat: number | null;
  endLng: number | null;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  replanning: boolean;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [step, setStep] = useState<Step>("locating");
  const [fix, setFix] = useState<{ lat: number; lng: number } | null>(null);
  const [fixAt, setFixAt] = useState<Date | null>(null);
  const [denied, setDenied] = useState<boolean>(() => typeof navigator !== "undefined" && !navigator.geolocation);
  const [attempt, setAttempt] = useState(0);
  const [out, setOut] = useState<Set<string>>(() => new Set(items.filter((i) => i.excluded).map((i) => i.stopKey)));
  const [cascade, setCascade] = useState<PlanItemProps | null>(null);
  // Held here, not written, until the route is actually ordered. A driver
  // who changes the finish and then backs out has changed nothing.
  const [end, setEnd] = useState<EndChoice>(null);

  // Asked afresh every time this opens, and never remembered between times.
  // A driver sorts their stops from a pharmacy car park at two, and again
  // from the far side of the city at four; a fix kept from the first would
  // sort the second round from a place they left two hours ago, and every
  // leg after the first would be wrong without anything looking wrong.
  useEffect(() => {
    if (!navigator.geolocation) return;
    let live = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!live) return;
        // Same as on the map: the grant is recorded where it is observed,
        // because the browser will not report it honestly afterwards.
        rememberLocationAllowed();
        setFix({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setFixAt(new Date());
        setStep("end");
      },
      () => live && setDenied(true),
      // maximumAge 0: no cached fix, however recent. The phone is in a
      // moving van, and half a minute of one is several streets.
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  const retry = () => {
    if (!navigator.geolocation) return;
    setDenied(false);
    setAttempt((n) => n + 1);
  };

  const asked = replanning ? items.filter((i) => i.isNew && !i.excluded) : items.filter((i) => !i.excluded);
  const heldBack = items.filter((i) => out.has(i.stopKey));
  // Only worth asking about when something was left out of a route that
  // already exists. On a first plan, or after clearing, there is nothing to
  // have changed your mind about.
  const reviewHeld = replanning && heldBack.length > 0;
  const keeping = items.length - out.size;

  /** Parcels still on a counter the driver has just taken out. */
  const attached = (pickup: PlanItemProps) =>
    items.filter((i) => i.kind === "delivery" && i.status === "assigned" && i.pharmacyId === pickup.pharmacyId);

  const exclude = (item: PlanItemProps) => {
    if (item.kind === "pickup" && attached(item).length > 0) {
      setCascade(item);
      return;
    }
    setOut((s) => new Set(s).add(item.stopKey));
  };

  const include = (key: string) =>
    setOut((s) => {
      const next = new Set(s);
      next.delete(key);
      return next;
    });

  const confirmCascade = () => {
    if (!cascade) return;
    setOut((s) => {
      const next = new Set(s);
      next.add(cascade.stopKey);
      for (const b of attached(cascade)) next.add(b.stopKey);
      return next;
    });
    setCascade(null);
  };

  const plan = () => {
    if (!fix) return;
    start(async () => {
      const r = await optimize({ startAt: fix, excludeKeys: [...out], endAt: end });
      if (!r.ok) {
        toast.error(r.error ?? "Could not order your stops");
        return;
      }
      toast.success("Sorted from where you are");
      onClose();
      router.refresh();
    });
  };

  const run = (fn: () => Promise<Result>, then?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      then?.();
      router.refresh();
    });

  return (
    <>
      <DialogContent
        title={TITLES[step]}
        description={DESCRIPTIONS[step]}
        hideClose={step === "locating" && !denied}
      >
        {step === "locating" ? (
          <Locating denied={denied} onRetry={retry} onCancel={onClose} />
        ) : step === "end" ? (
          <EndStep
            fixAt={fixAt}
            homeLabel={homeLabel}
            homeLat={homeLat}
            homeLng={homeLng}
            currentLabel={endLabel}
            currentLat={endLat}
            currentLng={endLng}
            busy={busy}
            run={run}
            onPick={(choice) => {
              setEnd(choice);
              setStep("pick");
            }}
          />
        ) : step === "pick" ? (
          <PickStep
            items={asked}
            out={out}
            replanning={replanning}
            busy={busy}
            keeping={keeping}
            nextLabel={reviewHeld ? null : `Sort ${keeping}`}
            onExclude={exclude}
            onInclude={include}
            onBack={() => setStep("end")}
            onNext={() => (reviewHeld ? setStep("excluded") : plan())}
          />
        ) : (
          <ExcludedStep
            items={heldBack}
            busy={busy}
            keeping={keeping}
            onInclude={include}
            onBack={() => setStep("pick")}
            onPlan={plan}
          />
        )}
      </DialogContent>

      <Dialog open={!!cascade} onOpenChange={(o) => !o && setCascade(null)}>
        <DialogContent
          title="The parcels go with it"
          description={cascade ? `${cascade.label} is still holding them.` : undefined}
        >
          <Alert tone="warning">
            {cascade ? attached(cascade).length : 0}{" "}
            {cascade && attached(cascade).length === 1 ? "delivery is" : "deliveries are"} waiting on this counter. Leave
            the counter out and they come out too — you cannot deliver a bag you have not collected.
          </Alert>
          <ul className="mt-3 list-none space-y-1.5">
            {(cascade ? attached(cascade) : []).map((b) => (
              <li key={b.stopKey} className="text-sm text-ink-700">
                <span className="font-medium text-ink-900">{b.label}</span>
                {b.addressLine ? <span className="block truncate text-xs text-ink-500">{b.addressLine}</span> : null}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setCascade(null)}>
              Keep it in
            </Button>
            <Button className="flex-1" onClick={confirmCascade}>
              Take all of it out
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

const TITLES: Record<Step, string> = {
  locating: "Finding you",
  end: "Where do you finish?",
  pick: "Handing orders to other drivers?",
  excluded: "Left out",
};

const DESCRIPTIONS: Record<Step, string> = {
  locating: "Your stops are sorted from where you are standing, not from your home address.",
  end: "Your last stop decides the order of everything before it.",
  pick:
    "Cross off anything you are not delivering today, or that you are handing to another driver. " +
    "Crossed-off stops will not be in your route.",
  excluded: "Put back anything you have changed your mind about.",
};

function Locating({ denied, onRetry, onCancel }: { denied: boolean; onRetry: () => void; onCancel: () => void }) {
  if (!denied) {
    return (
      <p className="flex items-center gap-2 py-4 text-sm text-ink-600">
        <Crosshair className="size-4 animate-pulse text-brand-600" /> Asking your phone where you are…
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <Alert tone="warning" title="Can't sort without your location">
        Stops sorted from the wrong starting point are sorted wrongly the whole way through, so nothing will be sorted
        until your phone shares where you are. Allow location for this site and try again.
      </Alert>
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onCancel}>
          Not now
        </Button>
        <Button className="flex-1" onClick={onRetry}>
          <Crosshair /> Try again
        </Button>
      </div>
    </div>
  );
}

/**
 * Home, somewhere else, or nowhere at all.
 *
 * A driver with no home address on file is asked for one here and it is
 * saved on them, not just on today's stops — it is the same answer every
 * day and typing it every morning is how it ends up wrong.
 */
function EndStep({
  fixAt, homeLabel, homeLat, homeLng, currentLabel, currentLat, currentLng, busy, run, onPick,
}: {
  /** When this round's starting fix was taken. */
  fixAt: Date | null;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  currentLabel: string | null;
  currentLat: number | null;
  currentLng: number | null;
  busy: boolean;
  run: (fn: () => Promise<Result>, then?: () => void) => void;
  onPick: (choice: EndChoice) => void;
}) {
  const [mode, setMode] = useState<null | "home" | "other">(null);
  const [text, setText] = useState("");
  const [address, setAddress] = useState<AddressValue | null>(null);
  const hasHome = homeLabel != null && homeLat != null && homeLng != null;

  if (mode) {
    const confirm = () => {
      if (!address?.lat || !address?.lng) return;
      const choice = { label: address.line, lat: address.lat, lng: address.lng };
      if (mode === "other") {
        onPick(choice);
        return;
      }
      run(() => setHomeAddress({ label: address.line, lat: address.lat!, lng: address.lng! }), () => onPick(choice));
    };
    return (
      <div className="space-y-3">
        {mode === "home" ? (
          <p className="text-xs text-ink-500">Saved as your home address. You will not be asked for it again.</p>
        ) : null}
        <AddressAutocomplete
          value={text}
          onChange={(t) => {
            setText(t);
            setAddress(null);
          }}
          onSelect={(v) => {
            setAddress(v);
            setText(v.line);
          }}
          placeholder={mode === "home" ? "Search your home address" : "Search where you finish"}
          autoFocus
        />
        <Button className="w-full" loading={busy} disabled={!address?.lat || !address?.lng} onClick={confirm}>
          <Check /> Finish here
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => setMode(null)}>
          Back
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* The phone is asked for a fresh fix every time this opens, but the
          browser shows its own dialog only the first time ever — so from
          then on this step passes in silence and a driver has no way of
          telling their current position was taken at all. Say it. */}
      {fixAt ? (
        <p className="flex items-center gap-1.5 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-800">
          <LocateFixed className="size-3.5 shrink-0" />
          <span>
            Starting from where you are now, as of{" "}
            {fixAt.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: BUSINESS_ZONE })}
          </span>
        </p>
      ) : null}
      <Button
        className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
        onClick={() => (hasHome ? onPick({ label: homeLabel, lat: homeLat, lng: homeLng }) : setMode("home"))}
      >
        <span className="flex items-center gap-2 font-semibold">
          <House className="size-4" /> {hasHome ? "Home" : "Set your home address"}
        </span>
        <span className="text-xs font-normal opacity-80">
          {hasHome ? homeLabel : "Asked once, then it is always here."}
        </span>
      </Button>
      <Button
        variant="outline"
        className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
        onClick={() => setMode("other")}
      >
        <span className="flex items-center gap-2 font-semibold">
          <MapPin className="size-4" /> Somewhere else
        </span>
        <span className="text-xs font-normal text-ink-500">
          {currentLabel && currentLabel !== homeLabel ? `Last time: ${currentLabel}` : "A depot, a second job, a school run."}
        </span>
      </Button>
      {currentLabel && currentLabel !== homeLabel && currentLat != null && currentLng != null ? (
        <Button
          variant="ghost"
          className="h-auto w-full justify-start whitespace-normal rounded-2xl px-4 py-2 text-left text-xs"
          onClick={() => onPick({ label: currentLabel, lat: currentLat, lng: currentLng })}
        >
          Use {currentLabel} again
        </Button>
      ) : null}
      <Button
        variant="ghost"
        className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
        onClick={() => onPick(null)}
      >
        <span className="font-semibold">None</span>
        <span className="text-xs font-normal text-ink-500">Stop after the last delivery, with no way back.</span>
      </Button>
    </div>
  );
}

function PickStep({
  items, out, replanning, busy, keeping, nextLabel, onExclude, onInclude, onBack, onNext,
}: {
  items: PlanItemProps[];
  out: Set<string>;
  replanning: boolean;
  busy: boolean;
  keeping: number;
  /** The last step's label, or null when another question follows. */
  nextLabel: string | null;
  onExclude: (i: PlanItemProps) => void;
  onInclude: (key: string) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="py-2 text-sm text-ink-600">
          {replanning
            ? "Nothing new since you last sorted. Everything already in your route stays in it."
            : "You have no pickups or deliveries right now."}
        </p>
      ) : (
        <>
          {replanning ? (
            <p className="text-xs text-ink-500">New since you last sorted. Clear your route to change the rest.</p>
          ) : null}
          <ul className="list-none space-y-1.5">
            {items.map((i) => (
              <ItemRow key={i.stopKey} item={i} out={out.has(i.stopKey)} onExclude={onExclude} onInclude={onInclude} />
            ))}
          </ul>
        </>
      )}
      <div className="flex gap-2 pt-1">
        <Button variant="outline" className="flex-1" onClick={onBack}>
          Back
        </Button>
        <Button
          className="flex-1"
          loading={busy}
          loadingText="Sorting…"
          disabled={keeping === 0}
          onClick={onNext}
        >
          {nextLabel ?? "Carry on"} <ArrowRight />
        </Button>
      </div>
    </div>
  );
}

function ItemRow({
  item, out, onExclude, onInclude,
}: {
  item: PlanItemProps;
  out: boolean;
  onExclude: (i: PlanItemProps) => void;
  onInclude: (key: string) => void;
}) {
  return (
    <li
      className={`flex items-center gap-2.5 rounded-xl border border-ink-200 p-2.5 ${
        out ? "bg-ink-50 opacity-60" : "bg-white"
      }`}
    >
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-lg ${
          item.kind === "pickup" ? "bg-accent-500 text-ink-950" : "bg-brand-600 text-white"
        }`}
      >
        {item.kind === "pickup" ? <Package className="size-4" /> : <MapPin className="size-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-semibold ${out ? "text-ink-500 line-through" : "text-ink-900"}`}>
          {item.label}
        </span>
        <span className="block truncate text-[11px] text-ink-500">
          {item.kind === "pickup"
            ? `${item.parcelCount} to collect`
            : [item.bagNumber != null ? `bag #${item.bagNumber}` : null, item.addressLine].filter(Boolean).join(" · ")}
        </span>
      </span>
      {item.isNew ? (
        <Badge tone="brand" className="shrink-0">
          new
        </Badge>
      ) : null}
      {out ? (
        <Button size="sm" variant="ghost" onClick={() => onInclude(item.stopKey)} aria-label={`Put ${item.label} back in`}>
          <Undo2 />
        </Button>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => onExclude(item)} aria-label={`Cross off ${item.label}`}>
          <X />
        </Button>
      )}
    </li>
  );
}

function ExcludedStep({
  items, busy, keeping, onInclude, onBack, onPlan,
}: {
  items: PlanItemProps[];
  busy: boolean;
  keeping: number;
  onInclude: (key: string) => void;
  onBack: () => void;
  onPlan: () => void;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-500">These stay yours and stay on your orders list. They are just not stops.</p>
      <ul className="list-none space-y-1.5">
        {items.map((i) => (
          <ItemRow key={i.stopKey} item={i} out onExclude={() => undefined} onInclude={onInclude} />
        ))}
      </ul>
      <div className="flex gap-2 pt-1">
        <Button variant="outline" className="flex-1" onClick={onBack}>
          Back
        </Button>
        <Button className="flex-1" loading={busy} loadingText="Sorting…" disabled={keeping === 0} onClick={onPlan}>
          Sort {keeping} <ArrowRight />
        </Button>
      </div>
    </div>
  );
}

/**
 * Throws the order away and everything decided about it.
 *
 * Deliberately a confirmation and not an undo: what it throws away is an
 * ordering, and the deliveries it was an ordering of are untouched and
 * still on the driver's list. The warning is about the decisions, which are
 * the part that took them any time.
 */
export function ClearRouteButton({
  held, run, busy,
}: {
  held: number;
  run: (fn: () => Promise<Result>, done?: string) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => setOpen(true)} aria-label="Clear your route and start again">
        <Trash2 />
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent title="Clear your route?" description="The deliveries stay yours. Only the order goes.">
          <Alert tone="warning">
            The order you are driving goes, and so does everything you crossed off
            {held > 0 ? ` — all ${held} of them` : ""}. You start again from everything you have.
          </Alert>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              onClick={() => {
                run(() => clearRouteAction(), "Route cleared");
                setOpen(false);
              }}
            >
              <Trash2 /> Clear it
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
