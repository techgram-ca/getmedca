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
import { isOutstanding } from "@getmed/core/collections/state";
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
  tabFilter,
  pharmacyFilter,
  kindFilter,
}: {
  items: CollectionView[];
  incoming: CollectionHandoverSummary[];
  outgoing: CollectionHandoverSummary[];
  drivers: { id: string; name: string }[];
  tabFilter: string;
  pharmacyFilter: string;
  kindFilter: string;
}) {
  // A default passed as the server value vanishes at hydration, because the
  // client reads an absent param as "". It has to be applied to the result.
  const tab = useUrlParam("tab", tabFilter) || "open";
  const pharmacy = useUrlParam("pharmacy", pharmacyFilter);
  const kind = useUrlParam("kind", kindFilter);

  // Everything already offered to someone else is out of this driver's
  // hands in every way that matters: they must not hand it back or offer
  // it again while the other driver is still deciding.
  const offered = useMemo(
    () => new Set(outgoing.flatMap((h) => h.items.map((i) => i.id))),
    [outgoing],
  );

  const counters = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items) if (!seen.has(i.pharmacyId)) seen.set(i.pharmacyId, i.pharmacyName);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  const matches = (i: CollectionView) =>
    (!pharmacy || i.pharmacyId === pharmacy) && (!kind || i.kind === kind);

  // Open and settled mean here what they mean on the dispatcher's board and
  // the pharmacy's: open is anything a pharmacy saying yes or no to would
  // still change. `isOutstanding` is that rule, and it lives in core so the
  // three screens cannot drift apart. Something never collected is nobody's
  // to return, so it settles the moment it is recorded.
  const open = items.filter((i) => isOutstanding(i.state));
  const done = items.filter((i) => !isOutstanding(i.state));
  const openCount = open.filter(matches).length;
  const doneCount = done.filter(matches).length;

  const onOpen = tab === "open";
  // What is actually in the car, before any filter. The line below reports
  // this rather than the filtered list: narrowing to prescriptions does not
  // make the cash go away, and a driver who filtered to one counter and saw
  // the total drop would have every reason to think something had been lost.
  const carried = open.filter((i) => i.state === "with_driver" && !offered.has(i.id));
  const carriedCounters = new Set(carried.map((i) => i.pharmacyId)).size;
  const holding = carried.filter(matches);
  const waiting = open.filter((i) => i.state === "waiting").filter(matches);
  const queried = open.filter((i) => i.state === "disputed").filter(matches);
  // Still open: the driver said they could not collect, and the pharmacy's
  // three days to take that up are running. It used to drop straight into
  // Settled, which told the driver the matter was closed while the
  // pharmacy was still looking at it.
  const unanswered = open.filter((i) => i.state === "not_collected").filter(matches);
  // A query an admin has closed is not "with the pharmacy" — it may have
  // ended either way — and the answer is the one thing the driver most
  // wants to read, since it is a ruling on their own account of the door.
  const settledQueries = done.filter((i) => i.state === "resolved").filter(matches);
  const accepted = done
    .filter((i) => i.state !== "not_collected_closed" && i.state !== "resolved")
    .filter(matches);
  const missed = done.filter((i) => i.state === "not_collected_closed").filter(matches);

  const groups = new Map<string, CollectionView[]>();
  for (const i of holding) groups.set(i.pharmacyId, [...(groups.get(i.pharmacyId) ?? []), i]);

  const filtering = !!pharmacy || !!kind;
  const nothing = onOpen
    ? groups.size === 0 && waiting.length === 0 && queried.length === 0
    : accepted.length === 0 && missed.length === 0;

  return (
    <div className="space-y-4">
      {/* Handovers sit above the tabs: somebody is waiting on an answer,
          and it must not be hidden behind a tab this driver is not on. */}
      {incoming.map((h) => (
        <Incoming key={h.id} handover={h} />
      ))}

      <div role="tablist" aria-label="Collections" className="flex gap-1 rounded-xl bg-ink-100 p-1">
        {([["open", "Open", openCount], ["settled", "Settled", doneCount]] as const).map(([id, label, n]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setUrlParam("tab", id === "open" ? "" : id)}
            className={cn(
              "flex-1 rounded-lg px-3 py-1.5 text-sm font-medium",
              tab === id ? "bg-white text-ink-950 shadow-sm" : "text-ink-600",
            )}
          >
            {label} {n}
          </button>
        ))}
      </div>

      {onOpen && carried.length > 0 ? (
        <p className="flex items-start gap-2 rounded-xl border border-warning-500/40 bg-warning-50 px-3 py-2.5 text-sm font-medium text-amber-900">
          <Banknote className="mt-0.5 size-4 shrink-0" />
          <span>
            You are carrying {carrying(carried)} for {carriedCounters}{" "}
            {carriedCounters === 1 ? "pharmacy" : "pharmacies"}.
          </span>
        </p>
      ) : null}

      {/* Cash and prescriptions always, because a driver standing at a till
          wants one or the other. The counters only once there are several. */}
      <div className="flex flex-wrap gap-1.5">
        <Chip on={!pharmacy && !kind} onClick={() => { setUrlParam("pharmacy", ""); setUrlParam("kind", ""); }}>
          All
        </Chip>
        <Chip on={kind === "cash"} onClick={() => setUrlParam("kind", kind === "cash" ? "" : "cash")}>
          <Banknote className="size-3" /> Cash
        </Chip>
        <Chip
          on={kind === "prescription"}
          onClick={() => setUrlParam("kind", kind === "prescription" ? "" : "prescription")}
        >
          <FileText className="size-3" /> Prescriptions
        </Chip>
        {counters.length > 1
          ? counters.map(([id, name]) => (
              <Chip key={id} on={pharmacy === id} onClick={() => setUrlParam("pharmacy", pharmacy === id ? "" : id)}>
                {name}
              </Chip>
            ))
          : null}
      </div>

      {onOpen ? outgoing.map((h) => <Outgoing key={h.id} handover={h} />) : null}

      {nothing ? (
        <EmptyState
          title={filtering ? "Nothing matches that" : onOpen ? "Nothing to bring back" : "Nothing settled yet"}
          description={
            filtering
              ? "Clear the filters to see everything."
              : onOpen
                ? "Cash and prescriptions you collect at a door show up here until the pharmacy has them."
                : "Once a pharmacy confirms what you handed back, it moves here."
          }
        />
      ) : null}

      {onOpen ? (
        <>
          {[...groups.entries()].map(([pharmacyId, group]) => (
            <Counter key={pharmacyId} pharmacyId={pharmacyId} items={group} drivers={drivers} />
          ))}

          {waiting.length > 0 ? (
            <Section title="Handed back, waiting on the pharmacy">
              {waiting.map((i) => (
                <li key={i.id} className="px-4 py-3">
                  <Row item={i} showPharmacy />
                </li>
              ))}
            </Section>
          ) : null}

          {queried.length > 0 ? (
            <Section title="Queried">
              {queried.map((i) => (
                <li key={i.id} className="px-4 py-3">
                  <Row item={i} showPharmacy />
                  {/* Not always a missing hand-back any more: a pharmacy can
                      now query a collection the driver never made, where
                      "says they did not get this" describes nothing that
                      happened. The note is the query. */}
                  <p className="mt-1 pl-6 text-xs font-medium text-red-700">
                    {i.pharmacyName} queries this collection
                    {i.disputeNote ? `: ${i.disputeNote}` : ""}
                  </p>
                  {i.note ? <DriverNote label="Driver notes">{i.note}</DriverNote> : null}
                </li>
              ))}
            </Section>
          ) : null}

          {unanswered.length > 0 ? (
            <Section title="Could not collect">
              {unanswered.map((i) => (
                <li key={i.id} className="px-4 py-3">
                  <Row item={i} showPharmacy />
                  {i.note ? <p className="mt-1 pl-6 text-xs italic text-ink-500">{i.note}</p> : null}
                  <p className="mt-1 pl-6 text-xs text-ink-500">
                    Nothing for you to do. {i.pharmacyName} has three days to query it.
                  </p>
                </li>
              ))}
            </Section>
          ) : null}
        </>
      ) : (
        <>
          {settledQueries.length > 0 ? (
            <Section title="Queries settled">
              {settledQueries.map((i) => (
                <li key={i.id} className="px-4 py-3">
                  <Row item={i} showPharmacy />
                  {i.note ? <DriverNote label="Driver notes">{i.note}</DriverNote> : null}
                  {i.disputeNote ? (
                    <DriverNote label={`${i.pharmacyName} notes`}>{i.disputeNote}</DriverNote>
                  ) : null}
                  {/* The ruling on their own account of the door. Shown
                      here because it was only ever on the admin's screen,
                      and the driver is the person it is about. */}
                  {i.resolution ? <DriverNote label="Admin notes">{i.resolution}</DriverNote> : null}
                </li>
              ))}
            </Section>
          ) : null}

          {accepted.length > 0 ? (
            <Section title="With the pharmacy">
              {accepted.slice(0, 50).map((i) => (
                <li key={i.id} className="px-4 py-3">
                  <Row item={i} showPharmacy />
                </li>
              ))}
            </Section>
          ) : null}

          {missed.length > 0 ? (
            <Section title="Could not collect">
              {missed.map((i) => (
                <li key={i.id} className="px-4 py-3">
                  <Row item={i} showPharmacy />
                  {i.note ? <p className="mt-1 pl-6 text-xs italic text-ink-500">{i.note}</p> : null}
                </li>
              ))}
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}

/** One person's words on a collection, said to be theirs. */
function DriverNote({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <p className="mt-1 pl-6 text-xs text-ink-600">
      <span className="font-semibold">{label}:</span> <span className="italic">{children}</span>
    </p>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="surface overflow-hidden">
      <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-950">{title}</h2>
      <ul className="divide-y divide-ink-100">{children}</ul>
    </section>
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
  const [busy, setBusy] = useState<string | null>(null);
  const [offer, setOffer] = useState<CollectionView[] | null>(null);
  const router = useRouter();
  const cash = money(items);
  const scripts = items.filter((i) => i.kind === "prescription").length;
  const many = items.length > 1;

  // Every row goes back on its own, because a counter does not always take
  // the lot: a pharmacist signs for the cash, finds one script is for a
  // patient they have already rung about, and sends the rest back to the
  // car. A driver who could only hand over everything or nothing would
  // have to walk out still holding what was accepted.
  //
  // Handing it all over is still one tap, still the common case, and still
  // the button that looks like the answer.
  const send = (chosen: CollectionView[], tag: string) =>
    start(async () => {
      setBusy(tag);
      const r = await handBackAction(pharmacyId, chosen.map((i) => i.id));
      setBusy(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(
        chosen.length === 1
          ? "Handed back. The pharmacy has three days to confirm."
          : `${chosen.length} handed back. The pharmacy has three days to confirm.`,
      );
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
            {/* Only where there is a choice to make. One thing in the card
                means the button below it already does this, and two ways to
                do the same thing is a thing to read rather than a thing to
                use. */}
            {many ? (
              <div className="mt-2 flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  disabled={pending}
                  onClick={() => send([i], i.id)}
                >
                  {busy === i.id ? "Sending…" : "Hand back"}
                </Button>
                {drivers.length > 0 ? (
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOffer([i])}>
                    <ArrowLeftRight /> Another driver
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {/* Always the main action, whether it covers one thing or four. */}
      <div className="border-t border-ink-100 p-3">
        <Button className="w-full" disabled={pending} onClick={() => send(items, "all")}>
          {busy === "all" ? "Sending…" : many ? `Hand back all ${items.length}` : "Hand back to pharmacy"}
        </Button>
        {/* Spelled out rather than an icon beside it: a driver who cannot
            find this drives another counter's money home. */}
        {drivers.length > 0 ? (
          <Button
            className="mt-1.5 w-full"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => setOffer(items)}
          >
            <ArrowLeftRight />{" "}
            {many ? `Hand all ${items.length} to another driver` : "Hand it to another driver"}
          </Button>
        ) : null}
      </div>
      {/* Keyed on what is being offered, so the dialog starts from the row
          that opened it rather than from whatever opened it last. */}
      {offer ? (
        <OfferDialog
          key={offer.map((i) => i.id).join(",")}
          open
          onClose={() => setOffer(null)}
          items={offer}
          drivers={drivers}
        />
      ) : null}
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
  const one = items.length === 1;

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

  const label = (i: CollectionView) => (
    <span className="min-w-0 flex-1 truncate">
      <span className="font-medium">{i.kind === "cash" ? formatCurrency(i.amount ?? 0) : "Prescription"}</span>
      <span className="text-ink-500"> · {i.patientName}</span>
    </span>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Hand ${items[0]?.pharmacyName} over to another driver`} className="max-w-sm">
        <p className="text-sm text-ink-600">
          It stays yours — and stays on your screen — until they take it.
        </p>
        {/* One thing needs no list to choose from: it is already chosen. */}
        {one && items[0] ? (
          <div className="mt-3 flex rounded-xl border border-ink-200 p-2.5 text-sm">{label(items[0])}</div>
        ) : (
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
                  {label(i)}
                </label>
              </li>
            ))}
          </ul>
        )}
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
          {pending ? "Offering…" : one ? "Offer it to them" : `Offer ${picked.length} to them`}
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
  if (item.state === "not_collected") return <Badge tone="warning">Not collected</Badge>;
  if (item.state === "not_collected_closed") return <Badge tone="neutral">Not collected</Badge>;
  return null;
}
