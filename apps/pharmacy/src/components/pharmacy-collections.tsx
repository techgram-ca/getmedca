"use client";

import { useState, useTransition } from "react";
import { ArrowRight, Banknote, FileText } from "lucide-react";
// The pure modules, not the barrel: that one can reach a database, and
// importing it from a client component drags `net` and `tls` into the
// browser bundle.
import {
  BOARD_STATUS_LABELS,
  BOARD_STATUS_TONES,
  BOARD_STATUS_WAITING_ON,
  type BoardItem,
} from "@getmed/core/collections/card";
import { timeLeft } from "@getmed/core/collections/state";
import { formatCurrency, formatDate, statusLabel } from "@getmed/core/format";
import { Badge, Button, Card, EmptyState, Textarea, cn, toast } from "@getmed/ui";
import { disputeAction, markReceivedAction } from "@/lib/actions/collections";
import { useUrlParam, setUrlParam } from "@/lib/url-state";

/**
 * What the driver took on this pharmacy's behalf, and where it is now.
 *
 * The same two tabs and the same words dispatch sees, so that a phone call
 * between the two is about the thing itself rather than about which screen
 * is right. What differs is that a pharmacy can act: confirm they have it,
 * or query it.
 */

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-xs font-medium transition-soft",
        on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-ink-200 text-ink-600 hover:bg-ink-50",
      )}
    >
      {children}
    </button>
  );
}

function Line({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-xs">
      <dt className="w-20 shrink-0 text-ink-400">{k}</dt>
      <dd className="min-w-0 flex-1 text-ink-700">{v}</dd>
    </div>
  );
}

/** One person's words on a collection, said to be theirs. */
function Note({
  label,
  tone,
  children,
}: {
  label: string;
  tone: "ink" | "danger" | "brand";
  children: React.ReactNode;
}) {
  // Only danger-100 and danger-500 are defined; the note this replaced
  // asked for danger-50 and danger-700 and so rendered with no background
  // and no colour at all.
  const tones = {
    ink: "bg-ink-100 text-ink-700",
    danger: "bg-danger-100 text-danger-500",
    brand: "bg-brand-50 text-brand-800",
  } as const;
  return (
    <div className={cn("mt-2 rounded-lg p-2.5 text-xs first:mt-3", tones[tone])}>
      <span className="font-semibold">{label}:</span> <span className="italic">{children}</span>
    </div>
  );
}

function Item({ item, readAt }: { item: BoardItem; readAt: string }) {
  const [pending, start] = useTransition();
  const [querying, setQuerying] = useState(false);
  const [note, setNote] = useState("");
  const cash = item.kind === "cash";
  const moved = item.collectedByName && item.driverName && item.collectedByName !== item.driverName;
  const left = item.openUntil ? timeLeft(item.openUntil, new Date(readAt)) : null;
  const waitingOn = BOARD_STATUS_WAITING_ON[item.status];
  // Only a real collections row can be answered; a card for something
  // nobody has been to the door for yet has no row behind it to act on.
  //
  // "Not collected" belongs here too. The driver saying they could not
  // collect is a claim about money, and it used to be the last word on
  // one: the card appeared with nothing to press, so a pharmacy whose
  // patient said they had paid had nowhere to say so.
  const missed = item.status === "not_collected";
  const actionable =
    !item.id.includes(":") && (missed || item.status === "returned" || item.status === "with_driver");

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (r.ok) { toast.success(ok); setQuerying(false); setNote(""); }
      else toast.error(r.error ?? "Something went wrong");
    });

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
          {cash ? <Banknote className="size-4 text-ink-400" /> : <FileText className="size-4 text-ink-400" />}
          {cash ? formatCurrency(item.amount ?? 0) : "Prescription"}
        </h3>
        <div className="text-right">
          <Badge tone={BOARD_STATUS_TONES[item.status]}>
            {item.status === "with_driver" && item.driverName
              ? `With ${item.driverName}`
              : BOARD_STATUS_LABELS[item.status]}
          </Badge>
          {left && waitingOn ? <p className="mt-1 text-[11px] text-ink-500">{left} {waitingOn}</p> : null}
        </div>
      </div>

      <dl className="mt-3 space-y-1">
        <Line k="Patient" v={item.patientName} />
        <Line k="Address" v={item.address} />
        <Line
          k="Order"
          v={
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <span className="font-mono text-ink-500">{item.reference}</span>
              {/* The order's own status already says "Delivered" or
                  "Delivery failed", so the trip only adds its time. */}
              <span className={item.deliveryOutcome === "failed" ? "text-danger-600" : undefined}>
                · {statusLabel(item.orderStatus)}
                {item.deliveryAt
                  ? ` ${formatDate(item.deliveryAt, { dateStyle: "medium", timeStyle: "short" })}`
                  : ""}
              </span>
            </span>
          }
        />
        <Line k="Requested" v={formatDate(item.requestedAt, { dateStyle: "medium", timeStyle: "short" })} />
        <Line
          k={moved ? "Carrying" : "Driver"}
          v={
            item.driverName ? (
              moved ? (
                <span className="inline-flex items-center gap-1">
                  {item.collectedByName} <ArrowRight className="size-3 text-ink-400" /> {item.driverName}
                </span>
              ) : item.driverName
            ) : <span className="text-ink-400">Not assigned yet</span>
          }
        />
        {item.settledAt ? (
          <Line k="Settled" v={formatDate(item.settledAt, { dateStyle: "medium", timeStyle: "short" })} />
        ) : null}
      </dl>

      {/* Three people can write on one collection and the card used to
          show two of them unlabelled, so a pharmacy reading it could not
          tell their own words from the driver's — and never saw how their
          query had been answered at all. */}
      {item.note ? <Note label="Driver notes" tone="ink">{item.note}</Note> : null}
      {item.disputeNote ? <Note label="Pharmacy notes" tone="danger">{item.disputeNote}</Note> : null}
      {item.resolution ? <Note label="Admin notes" tone="brand">{item.resolution}</Note> : null}

      {actionable ? (
        querying ? (
          <div className="mt-3 space-y-2">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
              placeholder={missed ? "What does the patient say happened?" : "What is wrong with it?"} maxLength={300} />
            <div className="flex gap-2">
              <Button size="sm" variant="danger" loading={pending} disabled={!note.trim()}
                onClick={() => run(() => disputeAction(item.id, note.trim()), "Query raised")}>
                Raise query
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setQuerying(false)} disabled={pending}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex gap-2">
            {/* Nothing arrived, so "We have it" would be a lie. What the
                pharmacy is agreeing to is the driver's account of the
                door. */}
            <Button size="sm" loading={pending}
              onClick={() => run(() => markReceivedAction([item.id]), missed ? "Closed" : "Marked as received")}>
              {missed ? "That's right" : "We have it"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setQuerying(true)} disabled={pending}>Query</Button>
          </div>
        )
      ) : null}
    </Card>
  );
}

export function PharmacyCollections({ items, readAt }: { items: BoardItem[]; readAt: string }) {
  const tab = useUrlParam("tab", "") || "open";
  const kind = useUrlParam("kind", "") || "all";
  const setFilter = (key: string, v: string) => setUrlParam(key, v === "all" ? "" : v);

  const matchesTab = (i: BoardItem, t: string) => (t === "open" ? i.settledAt === null : i.settledAt !== null);
  const pool = items.filter((i) => matchesTab(i, tab));
  const shown = pool.filter((i) => kind === "all" || i.kind === kind);

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Collections" className="flex border-b border-ink-200">
        {(["open", "settled"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t}
            onClick={() => setUrlParam("tab", t === "open" ? "" : t)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium capitalize transition-soft",
              tab === t ? "border-brand-600 text-brand-700" : "border-transparent text-ink-500 hover:text-ink-700",
            )}>
            {t} {items.filter((i) => matchesTab(i, t)).length}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Chip on={kind === "all"} onClick={() => setFilter("kind", "all")}>All {pool.length}</Chip>
        <Chip on={kind === "cash"} onClick={() => setFilter("kind", "cash")}>
          Cash {pool.filter((i) => i.kind === "cash").length}
        </Chip>
        <Chip on={kind === "prescription"} onClick={() => setFilter("kind", "prescription")}>
          Prescriptions {pool.filter((i) => i.kind === "prescription").length}
        </Chip>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          title={pool.length === 0 ? (tab === "open" ? "Nothing outstanding" : "Nothing settled yet") : "Nothing matches that filter"}
          description={
            pool.length === 0
              ? tab === "open"
                ? "Cash and prescriptions you ask a driver to bring back show up here from the moment you raise the order."
                : "Collections move here once you confirm them, or three days after the driver hands them back."
              : "Try the other filter."
          }
        />
      ) : (
        shown.map((i) => <Item key={i.id} item={i} readAt={readAt} />)
      )}
    </div>
  );
}
