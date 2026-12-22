"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  ArrowRight, Check, Crosshair, Flag, House, MapPin, Package, Plus, Trash2, Undo2, X,
} from "lucide-react";
import {
  AddressAutocomplete, Alert, Badge, Button, Dialog, DialogContent, Field, Input, toast,
  type AddressValue,
} from "@getmed/ui";
import { addWaypoint, clearRouteAction, optimize } from "@/lib/actions/route";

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

export type PlanPointProps = { id: string; label: string; addressLine: string | null };

type Step = "locating" | "end" | "pick" | "excluded" | "points";

/**
 * Everything a driver decides about a round, asked once, in order.
 *
 * The round used to be planned by a button and then argued with afterwards:
 * a cross on each stop, a reason to pick, a link that assumed what the
 * reason meant. Every decision now happens here, before the solver runs,
 * which is why no stop on the route has a cross any more.
 *
 * The order of the questions is the order the answers matter in. Where the
 * driver is standing decides every leg after it. Where they finish decides
 * the whole ordering and not just the last leg. What is in the round has to
 * be settled before anything can be ordered. Only then is there a round to
 * add a meeting point to.
 */
export function RoutePlanner(props: {
  open: boolean;
  onClose: () => void;
  items: PlanItemProps[];
  points: PlanPointProps[];
  endLabel: string | null;
  endLat: number | null;
  endLng: number | null;
  endConfirmed: boolean;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  /** A round already exists, so only what arrived since is asked about. */
  replanning: boolean;
}) {
  // Mounted only while it is open, so every answer starts from the server's
  // current list rather than from whatever the last run left behind. A
  // planner that reset itself in an effect would render once with the old
  // answers first, which is how a driver sees a delivery they excluded
  // yesterday flash back into the round.
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      {props.open ? <PlannerBody {...props} /> : null}
    </Dialog>
  );
}

type EndChoice = { label: string | null; lat: number | null; lng: number | null } | null;

function PlannerBody({
  onClose, items, points, endLabel, endLat, endLng, endConfirmed, homeLabel, homeLat, homeLng, replanning,
}: {
  onClose: () => void;
  items: PlanItemProps[];
  points: PlanPointProps[];
  endLabel: string | null;
  endLat: number | null;
  endLng: number | null;
  endConfirmed: boolean;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  replanning: boolean;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [step, setStep] = useState<Step>("locating");
  const [fix, setFix] = useState<{ lat: number; lng: number } | null>(null);
  const [denied, setDenied] = useState<boolean>(() => typeof navigator !== "undefined" && !navigator.geolocation);
  const [attempt, setAttempt] = useState(0);
  const [out, setOut] = useState<Set<string>>(() => new Set(items.filter((i) => i.excluded).map((i) => i.stopKey)));
  const [cascade, setCascade] = useState<PlanItemProps | null>(null);
  // Held here, not written, until the round is actually planned. A driver
  // who changes the finish and then backs out has changed nothing.
  const [end, setEnd] = useState<EndChoice>(null);

  // Asking the phone is the effect; every setState below it happens in a
  // callback, once the phone has answered.
  useEffect(() => {
    if (!navigator.geolocation) return;
    let live = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!live) return;
        setFix({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setStep("end");
      },
      () => live && setDenied(true),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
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

  /** Parcels still on a counter the driver has just taken out of the round. */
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
        toast.error(r.error ?? "Could not plan the round");
        return;
      }
      toast.success("Round planned from where you are");
      onClose();
      router.refresh();
    });
  };

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string, then?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      toast.success(done);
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
            current={endLabel}
            currentLat={endLat}
            currentLng={endLng}
            confirmed={endConfirmed}
            homeLabel={homeLabel}
            homeLat={homeLat}
            homeLng={homeLng}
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
            onExclude={exclude}
            onInclude={include}
            onBack={() => setStep("end")}
            onNext={() => setStep(heldBack.length > 0 ? "excluded" : "points")}
          />
        ) : step === "excluded" ? (
          <ExcludedStep
            items={heldBack}
            onInclude={include}
            onBack={() => setStep("pick")}
            onNext={() => setStep("points")}
          />
        ) : (
          <PointsStep
            points={points}
            busy={busy}
            run={run}
            onBack={() => setStep(heldBack.length > 0 ? "excluded" : "pick")}
            onPlan={plan}
            count={items.length - out.size}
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
  pick: "What is in this round?",
  excluded: "Left out of the round",
  points: "Anywhere else to stop?",
};

const DESCRIPTIONS: Record<Step, string> = {
  locating: "The round is planned from where you are standing, not from your home address.",
  end: "It decides the order of the whole round, not just the last leg.",
  pick: "Cross off anything you are not doing on this round. It stays yours either way.",
  excluded: "Put anything back that you have changed your mind about.",
  points: "A driver you are meeting, a depot, a break. They are ordered along with everything else.",
};

function Locating({
  denied, onRetry, onCancel,
}: {
  denied: boolean;
  onRetry: () => void;
  onCancel: () => void;
}) {
  if (!denied) {
    return (
      <p className="flex items-center gap-2 py-4 text-sm text-ink-600">
        <Crosshair className="size-4 animate-pulse text-brand-600" /> Asking your phone where you are…
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <Alert tone="warning" title="Can't plan without your location">
        A round ordered from the wrong starting point is ordered wrongly the whole way through, so this one will not be
        planned until your phone shares where you are. Allow location for this site and try again.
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

function EndStep({
  current, currentLat, currentLng, confirmed, homeLabel, homeLat, homeLng, onPick,
}: {
  current: string | null;
  currentLat: number | null;
  currentLng: number | null;
  confirmed: boolean;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  onPick: (choice: EndChoice) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState("");
  const [address, setAddress] = useState<AddressValue | null>(null);
  const hasHome = homeLabel != null && homeLat != null && homeLng != null;
  const set = (label: string | null, lat: number | null, lng: number | null) =>
    onPick(label == null && lat == null && lng == null ? null : { label, lat, lng });

  if (picking || (!hasHome && !confirmed)) {
    return (
      <div className="space-y-3">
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
          placeholder="Search where you finish"
          autoFocus
        />
        <Button
          className="w-full"
          disabled={!address?.lat || !address?.lng}
          onClick={() => address && set(address.line, address.lat ?? null, address.lng ?? null)}
        >
          <Check /> Finish here
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => setPicking(false)}>
          Back
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* The answer from last time, offered first. Most drivers finish in the
          same place every day and should be one tap from saying so. */}
      {confirmed && current ? (
        <Button
          className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
          onClick={() => set(current, currentLat, currentLng)}
        >
          <span className="flex items-center gap-2 font-semibold">
            <Flag className="size-4" /> Same as last round
          </span>
          <span className="text-xs font-normal opacity-80">{current}</span>
        </Button>
      ) : null}
      {hasHome && current !== homeLabel ? (
        <Button
          variant={confirmed && current ? "outline" : "primary"}
          className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
          onClick={() => set(homeLabel, homeLat, homeLng)}
        >
          <span className="flex items-center gap-2 font-semibold">
            <House className="size-4" /> Home
          </span>
          <span className="text-xs font-normal opacity-80">{homeLabel}</span>
        </Button>
      ) : null}
      <Button
        variant="outline"
        className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
        onClick={() => setPicking(true)}
      >
        <span className="flex items-center gap-2 font-semibold">
          <ArrowRight className="size-4" /> Somewhere else
        </span>
        <span className="text-xs font-normal text-ink-500">A depot, a second job, a school run.</span>
      </Button>
      <Button
        variant="ghost"
        className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
        onClick={() => set(null, null, null)}
      >
        <span className="font-semibold">Nowhere in particular</span>
        <span className="text-xs font-normal text-ink-500">The round is ordered without a way back.</span>
      </Button>
    </div>
  );
}

function PickStep({
  items, out, replanning, onExclude, onInclude, onBack, onNext,
}: {
  items: PlanItemProps[];
  out: Set<string>;
  replanning: boolean;
  onExclude: (i: PlanItemProps) => void;
  onInclude: (key: string) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const keeping = items.filter((i) => !out.has(i.stopKey)).length;
  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="py-2 text-sm text-ink-600">
          {replanning
            ? "Nothing new since the round was planned. Everything already in it stays in it."
            : "Nothing to plan — you have no pickups or deliveries right now."}
        </p>
      ) : (
        <>
          {replanning ? (
            <p className="text-xs text-ink-500">
              New since you planned the round. What is already in it is not shown — clear the round to start over.
            </p>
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
        <Button className="flex-1" onClick={onNext}>
          {keeping > 0 ? `Keep ${keeping}` : "Nothing in it"} <ArrowRight />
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
      className={`flex items-center gap-2.5 rounded-xl border p-2.5 ${
        out ? "border-ink-200 bg-ink-50 opacity-60" : "border-ink-200 bg-white"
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
        <Button size="sm" variant="ghost" onClick={() => onExclude(item)} aria-label={`Leave ${item.label} out`}>
          <X />
        </Button>
      )}
    </li>
  );
}

function ExcludedStep({
  items, onInclude, onBack, onNext,
}: {
  items: PlanItemProps[];
  onInclude: (key: string) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-500">
        These stay yours and stay on your list. They are simply not in this round.
      </p>
      <ul className="list-none space-y-1.5">
        {items.map((i) => (
          <ItemRow key={i.stopKey} item={i} out onExclude={() => undefined} onInclude={onInclude} />
        ))}
      </ul>
      <div className="flex gap-2 pt-1">
        <Button variant="outline" className="flex-1" onClick={onBack}>
          Back
        </Button>
        <Button className="flex-1" onClick={onNext}>
          Carry on <ArrowRight />
        </Button>
      </div>
    </div>
  );
}

function PointsStep({
  points, busy, run, onBack, onPlan, count,
}: {
  points: PlanPointProps[];
  busy: boolean;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>, done: string, then?: () => void) => void;
  onBack: () => void;
  onPlan: () => void;
  count: number;
}) {
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [address, setAddress] = useState<AddressValue | null>(null);

  const add = () =>
    run(
      () =>
        addWaypoint({
          label: label.trim(),
          addressLine: address?.line ?? undefined,
          lat: address?.lat ?? null,
          lng: address?.lng ?? null,
        }),
      "Stop added",
      () => {
        setLabel("");
        setText("");
        setAddress(null);
      },
    );

  return (
    <div className="space-y-3">
      {points.length > 0 ? (
        <ul className="list-none space-y-1.5">
          {points.map((p) => (
            <li key={p.id} className="flex items-center gap-2.5 rounded-xl border border-ink-200 p-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink-200 text-ink-700">
                <Flag className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink-900">{p.label}</span>
                <span className="block truncate text-[11px] text-ink-500">{p.addressLine ?? "No address"}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="space-y-2 rounded-xl border border-dashed border-ink-300 p-3">
        <Field label="What is it" htmlFor="pt-label">
          <Input
            id="pt-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Handover to other driver"
          />
        </Field>
        <Field label="Where" hint="Without an address it cannot be placed in the order.">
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
            placeholder="Search an address"
          />
        </Field>
        <Button
          variant="outline"
          className="w-full"
          loading={busy}
          disabled={label.trim().length < 2}
          onClick={add}
        >
          <Plus /> Add this stop
        </Button>
      </div>

      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onBack}>
          Back
        </Button>
        <Button className="flex-1" loading={busy} loadingText="Planning…" onClick={onPlan}>
          <Check /> Plan {count}
        </Button>
      </div>
    </div>
  );
}

/**
 * Ends the round and everything decided about it.
 *
 * Deliberately a confirmation and not an undo: what it throws away is a
 * plan, and the deliveries it was a plan for are untouched and still on the
 * driver's list. The warning is about the decisions, which are the part
 * that took them any time.
 */
export function ClearRouteButton({
  held, run, busy,
}: {
  held: number;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => setOpen(true)} aria-label="Clear the round and start again">
        <Trash2 />
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent
          title="Clear the round?"
          description="The deliveries stay yours. Only the plan goes."
        >
          <Alert tone="warning">
            The order you are driving goes, and so does everything you left out of it
            {held > 0 ? ` — all ${held} of them` : ""}. You start again from everything you have.
          </Alert>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              loading={clearing}
              onClick={() => {
                setClearing(true);
                run(() => clearRouteAction(), "Round cleared");
                setClearing(false);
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
