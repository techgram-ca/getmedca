"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  AlertTriangle, BellRing, Check, FileText, Mail, MailWarning, Paperclip, Pencil, Search, Undo2,
} from "lucide-react";
import { formatCurrency, formatDate, timeAgo } from "@getmed/core/format";
import { monthLabel, type AdminInvoiceRow, type AdminInvoiceTotals } from "@getmed/core/invoices";
import {
  Alert, Badge, Button, Checkbox, Dialog, DialogContent, EmptyState, Field, Input, Select, Stat,
  TBody, TD, TH, THead, TR, Table, toast,
} from "@getmed/ui";
import { markPaid, markUnpaid, sendReminders } from "@/lib/actions/invoices";
import { ComposeDialog, TemplateDialog } from "@/components/reminder-dialogs";

/**
 * A month's billing run.
 *
 * Changing the month reloads; everything else narrows what is already here.
 * Totals are recomputed from the visible rows, so a search for one pharmacy
 * answers "what does this one owe" without a second screen.
 */
export function InvoicesTable({
  month, months, rows, totals,
}: {
  month: string;
  months: string[];
  rows: AdminInvoiceRow[];
  totals: AdminInvoiceTotals;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "unpaid" | "paid">("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<AdminInvoiceRow | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(false);
  /** Which pharmacy's chaser is open for a last read, if any. */
  const [composing, setComposing] = useState<string | null>(null);
  const [bulkPdf, setBulkPdf] = useState(true);

  const closed = rows[0]?.closed ?? false;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === "unpaid" && (r.paidAt || r.total <= 0)) return false;
      if (status === "paid" && !r.paidAt) return false;
      if (!q) return true;
      return r.pharmacyName.toLowerCase().includes(q) || (r.email ?? "").toLowerCase().includes(q);
    });
  }, [rows, search, status]);

  const shown = useMemo(() => summariseVisible(visible), [visible]);
  const chaseable = visible.filter((r) => !r.paidAt && r.total > 0);
  const selected = chaseable.filter((r) => picked.has(r.pharmacyId));
  // What the Send button would actually do, which is not the same as what
  // was picked: a pharmacy with no address on file cannot be chased.
  const batch = selected.length > 0 ? selected : chaseable;
  const willEmail = batch.filter((r) => r.email);
  const cannotEmail = batch.filter((r) => !r.email);

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      if (r.message) toast.success(r.message);
      router.refresh();
    });

  const chase = (ids: string[]) =>
    start(async () => {
      const r = await sendReminders(month, ids, bulkPdf);
      if (!r.ok) {
        toast.error(r.error ?? "Could not send");
        return;
      }
      if (r.sent > 0) toast.success(`${r.sent} reminder${r.sent === 1 ? "" : "s"} sent`);
      // Never silent: a pharmacy with no address on file is the reason a
      // chase quietly reaches nobody, and that needs fixing, not hiding.
      for (const f of r.failures) toast.error(`${f.pharmacyName}: ${f.reason}`);
      if (r.sent === 0 && r.failures.length === 0) toast.error("There was nobody to remind");
      setPicked(new Set());
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Billed" value={formatCurrency(shown.billed)} hint={monthLabel(month)} />
        <Stat label="Paid" value={formatCurrency(shown.paid)} />
        <Stat label="Outstanding" value={formatCurrency(shown.outstanding)} tone={shown.outstanding > 0 ? "brand" : undefined} />
        <Stat label="Still to pay" value={shown.unpaidPharmacies} hint={`of ${shown.pharmacies} ${shown.pharmacies === 1 ? "pharmacy" : "pharmacies"}`} />
      </div>

      {!closed && rows.length > 0 ? (
        <Alert tone="info">
          {monthLabel(month)} is still running, so these totals will grow. A pharmacy chased now will be chased for
          a figure that is not final yet.
        </Alert>
      ) : null}

      <div className="surface flex flex-wrap items-end gap-3 p-3">
        <Field label="Month" htmlFor="month" className="w-44">
          <Select
            id="month"
            value={month}
            disabled={pending}
            onChange={(e) => router.push(`/invoices?month=${e.target.value}`)}
          >
            {months.map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </Select>
        </Field>

        <Field label="Pharmacy" htmlFor="search" className="min-w-56 flex-1">
          <span className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" />
            <Input
              id="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or email"
              className="pl-9"
            />
          </span>
        </Field>

        <Field label="Status" htmlFor="status" className="w-40">
          <Select id="status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">All</option>
            <option value="unpaid">Unpaid</option>
            <option value="paid">Paid</option>
          </Select>
        </Field>

        {/* Next to the thing it governs: a template edited on a settings
            page is one nobody finds when the wording turns out wrong. */}
        <Button variant="ghost" disabled={pending} onClick={() => setEditingTemplate(true)}>
          <Pencil /> Template
        </Button>

        <Button
          variant="outline"
          disabled={pending || chaseable.length === 0}
          onClick={() => setConfirmBulk(true)}
        >
          <BellRing />
          {selected.length > 0 ? `Remind ${selected.length} selected` : `Remind all unpaid (${chaseable.length})`}
        </Button>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<FileText />}
          title={`Nothing billed in ${monthLabel(month)}`}
          description="A pharmacy appears here once one of its deliveries has been charged."
        />
      ) : (
        <div className="surface overflow-hidden">
          <Table>
            <THead>
              <TR>
                <TH className="w-10">
                  <Checkbox
                    aria-label="Select every unpaid pharmacy"
                    checked={chaseable.length > 0 && selected.length === chaseable.length}
                    onCheckedChange={(on) => setPicked(on ? new Set(chaseable.map((r) => r.pharmacyId)) : new Set())}
                  />
                </TH>
                <TH>Pharmacy</TH>
                <TH>Deliveries</TH>
                <TH>Total</TH>
                <TH>Status</TH>
                <TH>Reminders</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {visible.map((r) => (
                <TR key={r.pharmacyId}>
                  <TD>
                    {r.paidAt || r.total <= 0 ? null : (
                      <Checkbox
                        aria-label={`Select ${r.pharmacyName}`}
                        checked={picked.has(r.pharmacyId)}
                        onCheckedChange={(on) =>
                          setPicked((p) => {
                            const next = new Set(p);
                            if (on) next.add(r.pharmacyId);
                            else next.delete(r.pharmacyId);
                            return next;
                          })
                        }
                      />
                    )}
                  </TD>
                  <TD>
                    <span className="font-medium text-ink-900">{r.pharmacyName}</span>
                    <span className="block text-xs text-ink-500">
                      {r.email ?? (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <MailWarning className="size-3" /> no email on file
                        </span>
                      )}
                    </span>
                  </TD>
                  <TD>
                    {r.deliveredCount}
                    {r.failedCount > 0 ? (
                      <Badge tone="warning" className="ml-2">+{r.failedCount} failed</Badge>
                    ) : null}
                  </TD>
                  <TD className="font-semibold">
                    {formatCurrency(r.total)}
                    {/* The charges moved after somebody paid. Saying "paid"
                        and nothing else is how the difference goes missing. */}
                    {r.paidAt && r.amountPaid != null && Math.abs(r.amountPaid - r.total) >= 0.01 ? (
                      <span className="block text-xs font-normal text-amber-700">
                        <AlertTriangle className="mr-1 inline size-3" />
                        paid {formatCurrency(r.amountPaid)} — {formatCurrency(r.total - r.amountPaid)} since added
                      </span>
                    ) : null}
                  </TD>
                  <TD>
                    {r.paidAt ? (
                      <>
                        <Badge tone="success">Paid</Badge>
                        <span className="block text-xs text-ink-500">
                          {formatDate(r.paidAt, { timeStyle: undefined })}
                          {r.paymentNote ? ` · ${r.paymentNote}` : ""}
                        </span>
                      </>
                    ) : r.total > 0 ? (
                      <Badge tone="warning">Unpaid</Badge>
                    ) : (
                      <Badge tone="neutral">Nothing owed</Badge>
                    )}
                  </TD>
                  <TD className="text-sm text-ink-600">
                    {r.reminderCount === 0 ? (
                      <span className="text-ink-400">—</span>
                    ) : (
                      <>
                        {r.reminderCount}×
                        {r.reminderLastSentAt ? (
                          <span className="block text-xs text-ink-500">{timeAgo(r.reminderLastSentAt)}</span>
                        ) : null}
                      </>
                    )}
                  </TD>
                  <TD>
                    <span className="flex justify-end gap-2">
                      {/* The same PDF the pharmacy downloads, built here.
                          Linking to the pharmacy app sent an admin to a
                          sign-in screen for an account they do not have. */}
                      <Button asChild size="sm" variant="ghost" title="Download this invoice as a PDF">
                        <a href={`/api/invoices/${r.pharmacyId}/${r.period}/pdf`} download>
                          <FileText />
                        </a>
                      </Button>
                      {r.paidAt ? (
                        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => markUnpaid(r.pharmacyId, r.period))}>
                          <Undo2 /> Not paid
                        </Button>
                      ) : r.total > 0 ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending || !r.email}
                            title={r.email ? undefined : "No email address on this pharmacy"}
                            onClick={() => setComposing(r.pharmacyId)}
                          >
                            <Mail /> Remind
                          </Button>
                          <Button size="sm" disabled={pending} onClick={() => setPaying(r)}>
                            <Check /> Mark paid
                          </Button>
                        </>
                      ) : null}
                    </span>
                  </TD>
                </TR>
              ))}
              {visible.length === 0 ? (
                <TR><TD colSpan={7} className="text-center text-ink-500">No pharmacy matches that.</TD></TR>
              ) : null}
            </TBody>
          </Table>
        </div>
      )}

      <MarkPaidDialog row={paying} onClose={() => setPaying(null)} onSave={run} pending={pending} />

      <TemplateDialog open={editingTemplate} onClose={() => setEditingTemplate(false)} />
      <ComposeDialog
        period={month}
        pharmacyId={composing}
        onClose={() => setComposing(null)}
        onSent={() => {
          setComposing(null);
          router.refresh();
        }}
      />

      <Dialog open={confirmBulk} onOpenChange={(o) => !o && setConfirmBulk(false)}>
        <DialogContent
          title={willEmail.length === 1 ? "Email 1 pharmacy?" : `Email ${willEmail.length} pharmacies?`}
          description={`Each one gets its own ${monthLabel(month)} invoice total and a link to the breakdown.`}
        >
          <div className="space-y-3">
            <ul className="max-h-56 list-none space-y-1 overflow-y-auto rounded-xl border border-ink-200 p-3 text-sm">
              {willEmail.map((r) => (
                <li key={r.pharmacyId} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate">{r.pharmacyName}</span>
                  <span className="shrink-0 font-medium">{formatCurrency(r.total)}</span>
                </li>
              ))}
              {willEmail.length === 0 ? <li className="text-ink-500">Nobody here has an email address on file.</li> : null}
            </ul>
            {/* Named rather than left out of the count: a pharmacy with no
                address is one nobody is chasing, and that is the thing to
                go and fix. */}
            {cannotEmail.length > 0 ? (
              <Alert tone="warning" title={`${cannotEmail.length} will be skipped — no email address`}>
                {cannotEmail.map((r) => r.pharmacyName).join(", ")}. Add an address on the pharmacy&apos;s profile to
                chase {cannotEmail.length === 1 ? "it" : "them"}.
              </Alert>
            ) : null}
            {!closed ? (
              <Alert tone="warning" title={`${monthLabel(month)} has not closed`}>
                These totals will still grow this month. Whoever pays what this email asks for will owe more by the
                end of it.
              </Alert>
            ) : null}
            <label className="flex items-center gap-2.5 text-sm text-ink-800">
              <Checkbox checked={bulkPdf} onCheckedChange={(on) => setBulkPdf(on === true)} />
              <span className="flex items-center gap-1.5">
                <Paperclip className="size-3.5 text-ink-500" /> Attach each invoice as a PDF
              </span>
            </label>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setConfirmBulk(false)}>Cancel</Button>
              <Button
                className="flex-1"
                loading={pending}
                loadingText="Sending…"
                disabled={willEmail.length === 0}
                onClick={() => {
                  setConfirmBulk(false);
                  chase(willEmail.map((r) => r.pharmacyId));
                }}
              >
                <BellRing /> Send
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function summariseVisible(rows: AdminInvoiceRow[]): AdminInvoiceTotals {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const billed = rows.reduce((s, r) => s + r.total, 0);
  const paid = rows.reduce((s, r) => (r.paidAt ? s + (r.amountPaid ?? r.total) : s), 0);
  return {
    billed: round2(billed),
    paid: round2(paid),
    outstanding: round2(billed - paid),
    pharmacies: rows.length,
    unpaidPharmacies: rows.filter((r) => !r.paidAt && r.total > 0).length,
  };
}

function MarkPaidDialog({
  row, onClose, onSave, pending,
}: {
  row: AdminInvoiceRow | null;
  onClose: () => void;
  onSave: (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => void;
  pending: boolean;
}) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const owed = row?.total ?? 0;
  const value = amount.trim() === "" ? owed : Number(amount);
  const valid = Number.isFinite(value) && value >= 0;

  return (
    <Dialog
      open={!!row}
      onOpenChange={(o) => {
        if (!o) {
          setAmount("");
          setNote("");
          onClose();
        }
      }}
    >
      <DialogContent
        title="Mark this invoice paid"
        description={row ? `${row.pharmacyName} · ${monthLabel(row.period)}` : undefined}
      >
        <div className="space-y-3">
          <Field label="Amount received" htmlFor="amt" hint={`Leave blank for the full ${formatCurrency(owed)}.`}>
            <Input
              id="amt"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={String(owed)}
              invalid={!valid}
            />
          </Field>
          <Field label="Note" htmlFor="note" optional hint="How it was paid, a cheque number, or why it was waived.">
            <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e-transfer" maxLength={200} />
          </Field>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
            <Button
              className="flex-1"
              disabled={!valid || pending}
              onClick={() => {
                if (!row || !valid) return;
                onSave(() => markPaid({ pharmacyId: row.pharmacyId, period: row.period, amount: value, note }));
                setAmount("");
                setNote("");
                onClose();
              }}
            >
              <Check /> Mark paid
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
