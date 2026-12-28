"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  Banknote,
  Check,
  ChevronRight,
  Clock,
  FileText,
  TriangleAlert,
  X,
} from "lucide-react";
import type { CollectionHandoverSummary, CollectionView } from "@getmed/core/collections";
import { formatCurrency, timeAgo } from "@getmed/core/format";
import { Badge, Button, Dialog, DialogContent, EmptyState, Textarea, cn, toast } from "@getmed/ui";
import {
  acceptCollectionHandoverAction,
  cancelCollectionHandoverAction,
  handBackAction,
  offerCollectionsAction,
  rejectCollectionHandoverAction,
} from "@/lib/actions/collections";
import { setUrlParam, useUrlParam } from "@/lib/url-state";

const money = (items: CollectionView[]) =>
  items.filter((i) => i.kind === "cash").reduce((sum, i) => sum + (i.amount ?? 0), 0);

/** "$80.00 and 1 prescription", leaving out whichever half is zero. */
const carrying = (items: CollectionView[]): string => {
  const cash = money(items);
  const scripts = items.filter((i) => i.kind === "prescription").length;
  return (
    [
      cash > 0 ? formatCurrency(cash) : null,
      scripts > 0 ? `${scripts} prescription${scripts === 1 ? "" : "s"}` : null,
    ]
      .filter(Boolean)
      .join(" and ") || "nothing"
  );
};

export function CollectionsView({
  items,
  incoming,
  outgoing,
  drivers,
  pharmacyFilter,
  kindFilter,
}: {
  items: CollectionView[];
  incoming: CollectionHandoverSummary[];
  outgoing: CollectionHandoverSummary[];
  drivers: { id: string; name: string }[];
  pharmacyFilter: string;
  kindFilter: string;
}) {
  const pharmacy = useUrlParam("pharmacy", pharmacyFilter);
  const kind = useUrlParam("kind", kindFilter);

  // Everything already offered to someone else is out of this driver's
  // hands in every way that matters: they must not hand it back or offer
  // it again while the other driver is still deciding.
  const offered = useMemo(
    () => new Set(outgoing.flatMap((h) => h.items.map((i) => i.id))),
    [outgoing],
  );

  const holding = items.filter((i) => i.state === "with_driver" && !offered.has(i.id));
  const counters = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items) if (!seen.has(i.pharmacyId)) seen.set(i.pharmacyId, i.pharmacyName);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  const matches = (i: CollectionView) =>
    (!pharmacy || i.pharmacyId === pharmacy) && (!kind || i.kind === kind);

  const shown = holding.filter(matches);
  const settled = items.filter((i) => i.state !== "with_driver" && i.state !== "not_collected").filter(matches);
  const missed = items.filter((i) => i.state === "not_collected").filter(matches);

  const groups = new Map<string, CollectionView[]>();
  for (const i of shown) groups.set(i.pharmacyId, [...(groups.get(i.pharmacyId) ?? []), i]);

  const filtering = !!pharmacy || !!kind;

  return (
    <div className="space-y-4">
      {incoming.map((h) => (
        <Incoming key={h.id} handover={h} />
      ))}

      {holding.length > 0 ? (
        <p className="flex items-start gap-2 rounded-xl border border-warning-500/40 bg-warning-50 px-3 py-2.5 text-sm font-medium text-amber-900">
          <Banknote className="mt-0.5 size-4 shrink-0" />
          <span>
            You are carrying {carrying(holding)} for {groups.size || counters.length}{" "}
            {(groups.size || counters.length) === 1 ? "pharmacy" : "pharmacies"}.
          </span>
        </p>
      ) : null}

      {/* Filters earn their place the moment a driver is standing at one
          till with four counters' money in the car. */}
      {counters.length > 1 || items.length > 4 ? (
        <div className="flex flex-wrap gap-1.5">
          <Chip on={!pharmacy && !kind} onClick={() => { setUrlParam("pharmacy", ""); setUrlParam("kind", ""); }}>
            All
          </Chip>
          {counters.map(([id, name]) => (
            <Chip key={id} on={pharmacy === id} onClick={() => setUrlParam("pharmacy", pharmacy === id ? "" : id)}>
              {name}
            </Chip>
          ))}
          <Chip on={kind === "cash"} onClick={() => setUrlParam("kind", kind === "cash" ? "" : "cash")}>
            <Banknote className="size-3" /> Cash
          </Chip>
          <Chip
            on={kind === "prescription"}
            onClick={() => setUrlParam("kind", kind === "prescription" ? "" : "prescription")}
          >
            <FileText className="size-3" /> Prescriptions
          </Chip>
        </div>
      ) : null}

      {outgoing.map((h) => (
        <Outgoing key={h.id} handover={h} />
      ))}

      {groups.size === 0 && settled.length === 0 && missed.length === 0 ? (
        <EmptyState
          title={filtering ? "Nothing matches that" : "Nothing to bring back"}
          description={
            filtering
              ? "Clear the filters to see everything you are carrying."
              : "Cash and prescriptions you collect at a door show up here until the pharmacy has them."
          }
        />
      ) : null}

      {[...groups.entries()].map(([pharmacyId, group]) => (
        <Counter key={pharmacyId} pharmacyId={pharmacyId} items={group} drivers={drivers} />
      ))}

      {missed.length > 0 ? (
        <section className="surface overflow-hidden">
          <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-950">Could not collect</h2>
          <ul className="divide-y divide-ink-100">
            {missed.map((i) => (
              <li key={i.id} className="px-4 py-3">
                <Row item={i} />
                {i.note ? <p className="mt-1 pl-6 text-xs italic text-ink-500">{i.note}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {settled.length > 0 ? (
        <section className="surface overflow-hidden">
          <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-950">Handed back</h2>
          <ul className="divide-y divide-ink-100">
            {settled.slice(0, 30).map((i) => (
              <li key={i.id} className="px-4 py-3">
                <Row item={i} showPharmacy />
                {i.state === "disputed" ? (
                  <p className="mt-1 pl-6 text-xs font-medium text-red-700">
                    {i.pharmacyName} says they did not get this{i.disputeNote ? `: ${i.disputeNote}` : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium",
        on ? "border-brand-600 bg-brand-600 text-white" : "border-ink-200 bg-white text-ink-700",
      )}
    >
      {children}
    </button>
  );
}

function Counter({
  pharmacyId,
  items,
  drivers,
}: {
  pharmacyId: string;
  items: CollectionView[];
  drivers: { id: string; name: string }[];
}) {
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  const [offering, setOffering] = useState(false);
  const router = useRouter();
  const cash = money(items);
  const scripts = items.filter((i) => i.kind === "prescription").length;

  const send = () =>
    start(async () => {
      const r = await handBackAction(pharmacyId, items.map((i) => i.id));
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setDone(true);
      toast.success("Handed back. The pharmacy has three days to confirm.");
      router.refresh();
    });

  return (
    <section className="surface overflow-hidden">
      <div className="border-b border-ink-100 px-4 py-3">
        <h2 className="font-semibold text-ink-950">{items[0]?.pharmacyName}</h2>
        <p className="mt-0.5 text-xs text-ink-500">
          {[cash > 0 ? formatCurrency(cash) : null, scripts > 0 ? `${scripts} prescription${scripts === 1 ? "" : "s"}` : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <ul className="divide-y divide-ink-100">
        {items.map((i) => (
          <li key={i.id} className="px-4 py-3">
            <Row item={i} />
          </li>
        ))}
      </ul>
      <div className="p-3">
        {/* One button for the whole counter: a driver hands the lot over in
            one go, and ticking parcels off one by one at the till is how
            something gets missed. */}
        <Button className="w-full" onClick={send} disabled={pending || done}>
          {done ? <Check /> : null}
          {done ? "Handed back" : pending ? "Sending…" : `Hand back to ${items[0]?.pharmacyName}`}
        </Button>
        {/* Spelled out rather than an icon beside it: a driver who cannot
            find this drives another counter's money home. */}
        {drivers.length > 0 ? (
          <Button
            className="mt-1.5 w-full"
            variant="ghost"
            size="sm"
            onClick={() => setOffering(true)}
            disabled={pending || done}
          >
            <ArrowLeftRight /> Hand it to another driver instead
          </Button>
        ) : null}
      </div>
      <OfferDialog
        open={offering}
        onClose={() => setOffering(false)}
        items={items}
        drivers={drivers}
      />
    </section>
  );
}

/** Choosing who, and which of it, goes to another car. */
function OfferDialog({
  open,
  onClose,
  items,
  drivers,
}: {
  open: boolean;
  onClose: () => void;
  items: CollectionView[];
  drivers: { id: string; name: string }[];
}) {
  const [pending, start] = useTransition();
  const [to, setTo] = useState("");
  const [picked, setPicked] = useState<string[]>(items.map((i) => i.id));
  const router = useRouter();

  const offer = () =>
    start(async () => {
      const r = await offerCollectionsAction(to, picked);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      onClose();
      toast.success("Offered. It stays yours until they take it.");
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Hand ${items[0]?.pharmacyName} over to another driver`} className="max-w-sm">
        <p className="text-sm text-ink-600">
          It stays yours — and stays on your screen — until they take it.
        </p>
        <ul className="mt-3 space-y-1.5">
          {items.map((i) => (
            <li key={i.id}>
              <label className="flex items-center gap-2.5 rounded-xl border border-ink-200 p-2.5 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={picked.includes(i.id)}
                  onChange={(e) =>
                    setPicked((p) => (e.target.checked ? [...p, i.id] : p.filter((x) => x !== i.id)))
                  }
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">
                    {i.kind === "cash" ? formatCurrency(i.amount ?? 0) : "Prescription"}
                  </span>
                  <span className="text-ink-500"> · {i.patientName}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <label className="block text-xs font-medium text-ink-600" htmlFor="offer-to">
            Hand it to
          </label>
          <select
            id="offer-to"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2.5 text-sm"
          >
            <option value="">Choose a driver…</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <Button className="mt-4 w-full" onClick={offer} disabled={pending || !to || picked.length === 0}>
          {pending ? "Offering…" : `Offer ${picked.length} to them`}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

/** Somebody wants to put their counter's money in this driver's car. */
function Incoming({ handover }: { handover: CollectionHandoverSummary }) {
  const [pending, start] = useTransition();
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const router = useRouter();

  const run = (fn: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error);
      else {
        setRefusing(false);
        toast.success(msg);
        router.refresh();
      }
    });

  return (
    <section className="surface border-brand-600/40 bg-brand-50/40 p-4">
      <h2 className="flex items-center gap-2 font-semibold text-ink-950">
        <ArrowLeftRight className="size-4 shrink-0 text-brand-700" />
        {handover.fromDriverName ?? "A driver"} wants to hand you this
      </h2>
      <ul className="mt-2 space-y-1">
        {handover.items.map((i) => (
          <li key={i.id} className="text-sm text-ink-700">
            <span className="font-medium">{i.kind === "cash" ? formatCurrency(i.amount ?? 0) : "Prescription"}</span>{" "}
            for {i.pharmacyName} · {i.patientName}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-500">
        Take it only once it is in your hands — the pharmacy will be told you are the one bringing it.
      </p>
      {refusing ? (
        <div className="mt-3">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            placeholder="Why can you not take it? They will see this."
          />
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="danger"
              disabled={pending}
              onClick={() => run(() => rejectCollectionHandoverAction(handover.id, reason), "They have been told")}
            >
              Send
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRefusing(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <Button
            className="flex-1"
            disabled={pending}
            onClick={() => run(() => acceptCollectionHandoverAction(handover.id), "It is yours to return now")}
          >
            <Check /> I have it
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setRefusing(true)}>
            <X /> Cannot take it
          </Button>
        </div>
      )}
    </section>
  );
}

/** What this driver has offered and is waiting on. */
function Outgoing({ handover }: { handover: CollectionHandoverSummary }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <section className="surface border-ink-200 bg-ink-50/60 p-3">
      <p className="text-sm font-medium text-ink-800">
        Waiting on {handover.toDriverName ?? "another driver"} to take{" "}
        {[
          handover.cash > 0 ? formatCurrency(handover.cash) : null,
          handover.scripts > 0 ? `${handover.scripts} prescription${handover.scripts === 1 ? "" : "s"}` : null,
        ]
          .filter(Boolean)
          .join(" and ")}
        .
      </p>
      <p className="mt-0.5 text-xs text-ink-500">Still yours until they do. Offered {timeAgo(handover.createdAt)}.</p>
      <Button
        className="mt-2"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await cancelCollectionHandoverAction(handover.id);
            if (!r.ok) toast.error(r.error);
            else {
              toast.success("Taken back");
              router.refresh();
            }
          })
        }
      >
        Take it back
      </Button>
    </section>
  );
}

function Row({ item, showPharmacy }: { item: CollectionView; showPharmacy?: boolean }) {
  const Icon = item.kind === "cash" ? Banknote : FileText;
  return (
    <div className="flex items-start gap-2">
      <Icon className={cn("mt-0.5 size-4 shrink-0", item.kind === "cash" ? "text-green-700" : "text-ink-400")} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink-950">
          <span>{item.kind === "cash" ? formatCurrency(item.amount ?? 0) : "Prescription"}</span>
          <StateTag item={item} />
        </p>
        <p className="mt-0.5 truncate text-xs text-ink-500">
          {item.patientName}
          {showPharmacy ? ` · ${item.pharmacyName}` : ""} · {timeAgo(item.collectedAt)}
        </p>
      </div>
      <Link
        href={`/orders/${item.orderId}`}
        aria-label="Open the delivery"
        className="shrink-0 rounded-lg p-1 text-ink-400 no-underline hover:bg-ink-50"
      >
        <ChevronRight className="size-4" />
      </Link>
    </div>
  );
}

function StateTag({ item }: { item: CollectionView }) {
  if (item.state === "waiting") {
    return (
      <Badge tone="warning">
        <Clock className="size-3" /> {item.daysLeft} {item.daysLeft === 1 ? "day" : "days"} left
      </Badge>
    );
  }
  if (item.state === "accepted") return <Badge tone="success">With the pharmacy</Badge>;
  if (item.state === "disputed") {
    return (
      <Badge tone="danger">
        <TriangleAlert className="size-3" /> Queried
      </Badge>
    );
  }
  if (item.state === "resolved") return <Badge tone="neutral">Settled</Badge>;
  if (item.state === "not_collected") return <Badge tone="neutral">Not collected</Badge>;
  return null;
}
