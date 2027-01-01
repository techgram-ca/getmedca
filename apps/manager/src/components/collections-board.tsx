"use client";

import { Badge, Card, EmptyState, cn } from "@getmed/ui";
import { Banknote, FileText, ArrowRight } from "lucide-react";
import { businessDay, formatCurrency, formatDate } from "@getmed/core/format";
import type { BoardItem, BoardStatus } from "@getmed/core/collections";
import { useUrlParam, setUrlParam } from "@/lib/url-state";

/**
 * Every collection a pharmacy asked for, and where it has got to.
 *
 * Read-only: a driver collects, a pharmacy confirms, an admin settles a
 * query. Dispatch does none of those and is still who gets rung up and
 * asked, so it sees all of it — including the ones nobody has been to yet,
 * which is the half the collections table cannot answer on its own.
 */

const LABELS: Record<BoardStatus, string> = {
  requested: "Pharmacy requested",
  no_answer: "Delivered, no answer",
  not_collected: "Could not collect",
  with_driver: "With driver",
  waiting: "With pharmacy",
  disputed: "Queried",
  settled: "Settled",
};

const TONES: Record<BoardStatus, "brand" | "warning" | "danger" | "neutral" | "info"> = {
  requested: "info",
  no_answer: "warning",
  not_collected: "warning",
  with_driver: "warning",
  waiting: "brand",
  disputed: "danger",
  settled: "neutral",
};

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

function Item({ item }: { item: BoardItem }) {
  const cash = item.kind === "cash";
  // Who took it at the door and who has it now are the same until the cash
  // changes cars. When they differ, both matter: a query turns on who was
  // handed it, and a chase turns on who is carrying it.
  const moved = item.collectedByName && item.driverName && item.collectedByName !== item.driverName;

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
          {cash ? <Banknote className="size-4 text-ink-400" /> : <FileText className="size-4 text-ink-400" />}
          {cash ? formatCurrency(item.amount ?? 0) : "Prescription"}
        </h3>
        <Badge tone={TONES[item.status]}>
          {LABELS[item.status]}
          {item.status === "waiting" ? ` · ${item.daysLeft > 0 ? `${item.daysLeft}d left` : "due today"}` : ""}
        </Badge>
      </div>

      <dl className="mt-3 space-y-1">
        <Line k="Pharmacy" v={item.pharmacyName} />
        <Line k="Patient" v={item.patientName} />
        <Line k="Address" v={item.address} />
        <Line k="Requested" v={formatDate(item.requestedAt, { dateStyle: "medium" })} />
        {item.deliveredAt ? (
          <Line k="Delivered" v={formatDate(item.deliveredAt, { dateStyle: "medium", timeStyle: "short" })} />
        ) : null}
        {item.settledAt ? (
          <Line k="Settled" v={formatDate(item.settledAt, { dateStyle: "medium", timeStyle: "short" })} />
        ) : null}
        <Line
          k={moved ? "Carrying" : "Driver"}
          v={
            item.driverName ? (
              moved ? (
                <span className="inline-flex items-center gap-1">
                  {item.collectedByName} <ArrowRight className="size-3 text-ink-400" /> {item.driverName}
                </span>
              ) : (
                item.driverName
              )
            ) : (
              <span className="text-ink-400">Not assigned yet</span>
            )
          }
        />
        {item.handovers.length > 1 ? (
          <Line
            k="Handovers"
            v={item.handovers.map((h) => `${h.from ?? "—"} → ${h.to ?? "—"}`).join(", ")}
          />
        ) : null}
        {item.note ? <Line k="Driver note" v={<span className="italic">“{item.note}”</span>} /> : null}
        {item.disputeNote ? (
          <Line k="Query" v={<span className="italic text-danger-700">“{item.disputeNote}”</span>} />
        ) : null}
        <Line k="Order" v={<span className="font-mono text-ink-500">{item.reference}</span>} />
      </dl>
    </Card>
  );
}

/** The day, in Toronto, that a date input wants. */
const dayInput = (d: Date) => businessDay(d);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

export function CollectionsBoard({ items }: { items: BoardItem[] }) {
  // An absent parameter reads as empty on the client, so the default lives
  // here rather than in the hook's server fallback — passing "all" as that
  // fallback only works until hydration, and then every card disappears.
  const tab = useUrlParam("tab", "") || "open";
  const kind = useUrlParam("kind", "") || "all";
  const driver = useUrlParam("driver", "") || "all";
  // Read once at the top: whether a date was actually chosen decides both
  // the window and whether the reset is worth offering, and a hook cannot
  // be called inside the branch that needs the answer.
  const rawFrom = useUrlParam("from", "");
  const rawTo = useUrlParam("to", "");
  const from = rawFrom || dayInput(daysAgo(30));
  const to = rawTo || dayInput(new Date());
  // The default is not worth a query string: clear it instead of writing it.
  const setFilter = (key: string, v: string) => setUrlParam(key, v === "all" ? "" : v);

  // Open is everything still in play, whenever it was raised. Settled is
  // dated by when it stopped being open — not when it was delivered, which
  // can be a week earlier and would put it in the wrong window.
  const matchesTab = (i: BoardItem, t: string) => {
    if (t === "open") return i.status !== "settled";
    if (i.status !== "settled" || !i.settledAt) return false;
    const day = businessDay(new Date(i.settledAt));
    return day >= from && day <= to;
  };
  const pool = items.filter((i) => matchesTab(i, tab));

  // Either name matches: filtering by a driver should find what they took
  // at the door as well as what they are carrying for somebody else.
  const drivers = [...new Map(
    pool.flatMap((i) => [
      i.driverId && i.driverName ? ([i.driverId, i.driverName] as const) : null,
      i.collectedById && i.collectedByName ? ([i.collectedById, i.collectedByName] as const) : null,
    ].filter(Boolean) as (readonly [string, string])[]),
  )].sort((a, b) => a[1].localeCompare(b[1]));

  const shown = pool.filter(
    (i) =>
      (kind === "all" || i.kind === kind) &&
      (driver === "all" || i.driverId === driver || i.collectedById === driver),
  );

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Collections" className="flex border-b border-ink-200">
        {(["open", "settled"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setUrlParam("tab", t === "open" ? "" : t)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium capitalize transition-soft",
              tab === t ? "border-brand-600 text-brand-700" : "border-transparent text-ink-500 hover:text-ink-700",
            )}
          >
            {t} {items.filter((i) => matchesTab(i, t)).length}
          </button>
        ))}
      </div>

      {tab === "settled" ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-600">
          <label className="flex items-center gap-1">
            From
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => setUrlParam("from", e.target.value)}
              className="rounded-lg border border-ink-200 bg-white px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-1">
            To
            <input
              type="date"
              value={to}
              min={from}
              onChange={(e) => setUrlParam("to", e.target.value)}
              className="rounded-lg border border-ink-200 bg-white px-2 py-1"
            />
          </label>
          {rawFrom || rawTo ? (
            <button
              type="button"
              onClick={() => {
                setUrlParam("from", "");
                setUrlParam("to", "");
              }}
              className="text-brand-700 underline"
            >
              Last 30 days
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Chip on={kind === "all"} onClick={() => setFilter("kind", "all")}>
          All {pool.length}
        </Chip>
        <Chip on={kind === "cash"} onClick={() => setFilter("kind", "cash")}>
          Cash {pool.filter((i) => i.kind === "cash").length}
        </Chip>
        <Chip on={kind === "prescription"} onClick={() => setFilter("kind", "prescription")}>
          Prescriptions {pool.filter((i) => i.kind === "prescription").length}
        </Chip>
        {drivers.length > 0 ? (
          <select
            value={driver}
            onChange={(e) => setFilter("driver", e.target.value)}
            className="ml-auto rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs text-ink-700"
            aria-label="Filter by driver"
          >
            <option value="all">All drivers</option>
            {drivers.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          title={
            pool.length === 0
              ? tab === "open"
                ? "Nothing outstanding"
                : "Nothing settled in that window"
              : "Nothing matches that filter"
          }
          description={
            pool.length === 0
              ? tab === "open"
                ? "Cash and prescriptions a pharmacy asks for show up here from the moment the order is raised."
                : "Widen the dates to find older settlements."
              : "Try another driver, or clear the filter."
          }
        />
      ) : (
        shown.map((i) => <Item key={i.id} item={i} />)
      )}
    </div>
  );
}
