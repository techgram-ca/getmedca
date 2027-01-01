"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus, Trash2, Truck } from "lucide-react";
import { businessDay, formatCurrency, nationalDigits } from "@getmed/core/format";
import type { PatientOption } from "@getmed/core/patients";
import { AddressAutocomplete, Button, Checkbox, cn, Dialog, DialogContent, Field, FormError, FormErrorSummary, Input, LoadingOverlay, PhoneInput, Select, Textarea, toast, type AddressValue, type FieldIssue } from "@getmed/ui";
import { createManualOrdersAction } from "@/lib/actions/orders";
import { DeliveryQuote } from "./delivery-quote";
import { PatientPicker } from "./patient-picker";
import { useAddressQuotes } from "@/lib/use-address-quotes";
import { sanitizeCashInput } from "@getmed/core/validation";

/** The earliest day the date picker offers. */
const today = businessDay();

type Row = {
  key: number;
  /** The saved patient this order is for, once one has been chosen. */
  patient: PatientOption | null;
  orderType: "new" | "otc";
  patientName: string;
  patientPhone: string;
  patientDob: string;
  scheduledFor: string;
  collectPrescription: boolean;
  addressText: string;
  address: AddressValue | null;
  deliveryNotes: string;
  driverNotes: string;
  consentConfirmed: boolean;
  requiresRefrigeration: boolean;
  hasNarcotics: boolean;
  /** Blank means nothing is collected, which is not the same as collecting $0. */
  cashToCollect: string;
};

let nextKey = 1;
const blank = (): Row => ({
  key: nextKey++, patient: null, orderType: "new", patientName: "", patientPhone: "", patientDob: "", scheduledFor: "", collectPrescription: false, addressText: "", address: null,
  deliveryNotes: "", driverNotes: "", consentConfirmed: false,
  requiresRefrigeration: false, hasNarcotics: false, cashToCollect: "",
});

/**
 * "Add order" — the pharmacy enters orders taken by phone or in store.
 * Supports several orders in one submission; each row is validated and the
 * whole batch is rejected if any row fails, so nothing is half-created.
 */
export function AddOrderDialog({ refrigerationFee }: { refrigerationFee: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [errors, setErrors] = useState<Record<number, Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const quotes = useAddressQuotes(rows.map((r) => r.address));

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const LABELS: Record<string, string> = {
    patientName: "Patient name",
    patientPhone: "Mobile phone",
    patientDob: "Date of birth",
    scheduledFor: "Deliver on",
    deliveryAddress: "Delivery address",
    consentConfirmed: "Consent confirmation",
  };
  const summary: FieldIssue[] = Object.entries(errors).flatMap(([idx, fields]) =>
    Object.entries(fields).map(([field, message]) => ({
      field: `${field}-${rows[Number(idx)]?.key ?? idx}`,
      label: `Order ${Number(idx) + 1} — ${LABELS[field] ?? field}`,
      message,
    })),
  );
  const reset = () => {
    setRows([blank()]);
    setErrors({});
    setError(null);
  };

  const submit = () =>
    start(async () => {
      setError(null);
      setErrors({});
      // A typed address has no coordinates or postal code, so the order could
      // not be priced or routed. The picker supplies both.
      const unpicked = rows.findIndex((row) => row.address?.lat == null || row.address.lng == null || !row.address.postalCode);
      if (unpicked >= 0) {
        setErrors({ [unpicked]: { deliveryAddress: "Choose the address from the list of suggestions so we can price the delivery" } });
        setError("Check the highlighted address");
        return;
      }
      const r = await createManualOrdersAction({
        orders: rows.map((row) => ({
          orderType: row.orderType,
          patientId: row.patient?.id ?? null,
          patientName: row.patientName,
          patientPhone: row.patientPhone,
          patientDob: row.patientDob,
          scheduledFor: row.scheduledFor,
          collectPrescription: row.collectPrescription,
          deliveryAddress: { line: row.address?.line ?? row.addressText, city: row.address?.city ?? null, postalCode: row.address?.postalCode ?? null, lat: row.address?.lat ?? null, lng: row.address?.lng ?? null },
          deliveryNotes: row.deliveryNotes,
          driverNotes: row.driverNotes,
          consentConfirmed: row.consentConfirmed,
          requiresRefrigeration: row.requiresRefrigeration,
          hasNarcotics: row.hasNarcotics,
          cashToCollect: row.cashToCollect,
        })),
      });
      if (!r.ok) {
        setError(r.error);
        setErrors(r.rowErrors ?? {});
        return;
      }
      toast.success(r.created.length === 1 ? "Order added" : `${r.created.length} orders added`);
      setOpen(false);
      reset();
      router.refresh();
    });

  return (
    <>
      <Button onClick={() => setOpen(true)}><Plus /> Add order</Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
        <DialogContent
          title="Add order"
          description="For orders you took by phone or in store, prescription or over the counter. They skip the patient's OTP step and go straight to ready for delivery — once you add it, there is nothing else for you to do."
          className="max-w-3xl max-h-[90vh] overflow-y-auto"
        >
          <div className="relative">
            <LoadingOverlay show={pending} label="Creating orders…" />
            <div className="space-y-3">
              <FormErrorSummary issues={summary} />
              <FormError message={summary.length ? null : error} title="We couldn't create these orders" />
            </div>
          <div className="mt-3 space-y-4">
            {rows.map((row, i) => {
              const fe = (k: string) => errors[i]?.[k] ?? (k === "deliveryAddress" ? errors[i]?.["deliveryAddress"] : null);
              return (
                <fieldset key={row.key} className={cn("rounded-xl border border-ink-200 p-4", errors[i] && "border-danger-500/60")}>
                  <div className="mb-3 flex items-center justify-between">
                    <legend className="text-sm font-semibold">Order {i + 1}</legend>
                    {rows.length > 1 ? <Button type="button" size="sm" variant="ghost" className="text-danger-500" onClick={() => setRows((rs) => rs.filter((_, idx) => idx !== i))}><Trash2 /> Remove</Button> : null}
                  </div>
                  {/* Search first, with no mode to choose. Two buttons
                      asking "existing or new?" make somebody decide before
                      they know the answer — they do not find out whether a
                      patient is on file until they have searched. So the
                      search is always there, and the fields below are always
                      there: pick somebody and they fill in, or type and the
                      server saves them on submit. Either way there is
                      nothing to get wrong. */}
                  <Field
                    label="Patient"
                    htmlFor={`patient-${row.key}`}
                    className="mb-3"
                    hint="Search someone you have delivered to before, or just fill in the details below — they are saved for next time."
                  >
                    <PatientPicker
                      id={`patient-${row.key}`}
                      selected={row.patient}
                      onSelect={(pt) =>
                        update(i, {
                          patient: pt,
                          patientName: pt.name,
                          patientPhone: nationalDigits(pt.phone),
                          patientDob: pt.dob ?? "",
                          // Already on file, so it starts ticked. Still a
                          // box the pharmacist can untick: this order is
                          // theirs to attest to, not the record's.
                          consentConfirmed: pt.sms_consent_at != null,
                          // Only when there is one to carry: a saved patient
                          // with no address on file must not blank out an
                          // address already typed into this row.
                          ...(pt.address_line
                            ? {
                                addressText: [pt.address_line, pt.city, pt.postal_code].filter(Boolean).join(", "),
                                // Carried as a picked address when the point
                                // is on file, because it WAS picked — from
                                // the suggestions, on the order that created
                                // this patient. Asking a pharmacist to pick
                                // it again to prove something we already
                                // know is how this used to refuse a perfectly
                                // good address. Without a point it stays
                                // text, and the form says so rather than
                                // failing at submit.
                                address:
                                  pt.lat != null && pt.lng != null && pt.postal_code
                                    ? {
                                        line: pt.address_line,
                                        city: pt.city,
                                        postalCode: pt.postal_code,
                                        lat: pt.lat,
                                        lng: pt.lng,
                                      }
                                    : null,
                              }
                            : {}),
                        })
                      }
                      onClear={() => update(i, { patient: null, patientName: "", patientPhone: "", patientDob: "" })}
                    />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Patient name" htmlFor={`patientName-${row.key}`} required error={fe("patientName")}>
                      <Input id={`patientName-${row.key}`} value={row.patientName} onChange={(e) => update(i, { patientName: e.target.value })} invalid={!!fe("patientName")} />
                    </Field>
                    <Field label="Date of birth" htmlFor={`patientDob-${row.key}`} optional error={fe("patientDob")}>
                      <Input id={`patientDob-${row.key}`} type="date" value={row.patientDob} onChange={(e) => update(i, { patientDob: e.target.value })} />
                    </Field>
                    <Field label="Mobile phone" htmlFor={`patientPhone-${row.key}`} required error={fe("patientPhone")} hint="Receives SMS delivery updates.">
                      <PhoneInput id={`patientPhone-${row.key}`} value={row.patientPhone} onChange={(e) => update(i, { patientPhone: e.target.value })} invalid={!!fe("patientPhone")} />
                    </Field>
                    <Field label="Type" htmlFor={`type-${row.key}`}>
                      <Select id={`type-${row.key}`} value={row.orderType} onChange={(e) => update(i, { orderType: e.target.value as Row["orderType"] })}>
                        <option value="new">Prescription</option>
                        <option value="otc">Over the counter</option>
                      </Select>
                    </Field>
                    <Field label="Delivery address" htmlFor={`deliveryAddress-${row.key}`} required className="sm:col-span-2" error={fe("deliveryAddress")}>
                      <AddressAutocomplete
                        id={`deliveryAddress-${row.key}`}
                        value={row.addressText}
                        onChange={(t) => update(i, { addressText: t, address: null })}
                        onSelect={(a) => update(i, { address: a })}
                        placeholder="Street address, city"
                        invalid={!!fe("deliveryAddress")}
                      />
                      <DeliveryQuote {...quotes.stateFor(row.address)} className="mt-2" />
                      {row.patient && row.addressText && !row.address ? (
                        <p className="mt-1 text-xs text-amber-700">
                          {row.patient.name} has this address on file but not its exact location — pick it from the
                          suggestions once and it is kept for next time.
                        </p>
                      ) : null}
                    </Field>
                    <Field
                      label="Deliver on"
                      htmlFor={`scheduledFor-${row.key}`}
                      optional
                      error={fe("scheduledFor")}
                      hint="Leave blank to send it out as soon as a driver is free."
                      className="sm:col-span-2"
                    >
                      <Input
                        id={`scheduledFor-${row.key}`}
                        type="date"
                        min={today}
                        value={row.scheduledFor}
                        onChange={(e) => update(i, { scheduledFor: e.target.value })}
                      />
                    </Field>
                    <Field label="Delivery notes" htmlFor={`notes-${row.key}`} optional>
                      <Textarea id={`notes-${row.key}`} rows={3} placeholder="Unit, buzzer, drop-off instructions" value={row.deliveryNotes} onChange={(e) => update(i, { deliveryNotes: e.target.value })} />
                    </Field>
                    <Field label="Notes for driver" htmlFor={`all-${row.key}`} optional>
                      <Textarea id={`all-${row.key}`} rows={3} placeholder="Anything the driver should know at the door" value={row.driverNotes} onChange={(e) => update(i, { driverNotes: e.target.value })} />
                    </Field>
                    <div className="sm:col-span-2">
                      <HandlingFields
                        row={row}
                        refrigerationFee={refrigerationFee}
                        onChange={(patch) => update(i, patch)}
                        idSuffix={String(row.key)}
                        error={fe("cashToCollect") ?? undefined}
                      />
                    </div>
                  </div>
                  <label className="mt-3 flex items-start gap-2 text-xs text-ink-700">
                    <Checkbox checked={row.consentConfirmed} onCheckedChange={(v) => update(i, { consentConfirmed: v === true })} className="mt-0.5" />
                    <span>The customer agreed to have this delivered by GetMed, and to GetMed texting them updates about the delivery on this number.{fe("consentConfirmed") ? <span className="block text-danger-500">{fe("consentConfirmed")}</span> : null}</span>
                  </label>
                </fieldset>
              );
            })}
          </div>
          </div>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Button type="button" variant="outline" disabled={rows.length >= 20} onClick={() => setRows((rs) => [...rs, blank()])}><Plus /> Add another order</Button>
            <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
              <DeliveryTotal count={rows.length} {...quotes.total} />
              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
                <Button type="button" loading={pending} loadingText="Creating…" onClick={submit}>{rows.length > 1 ? `Create ${rows.length} orders` : "Create order"}</Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * What the whole submission costs in delivery, beside the button that commits
 * it. A pharmacy adding twenty orders was reading twenty separate prices and
 * adding them up by hand to know what the run came to.
 *
 * Addresses still being priced are counted rather than hidden, so a total that
 * is not yet the whole total never reads as one.
 */
function DeliveryTotal({ count, sum, priced, unpriced }: { count: number; sum: number; priced: number; unpriced: number }) {
  if (count < 2 || priced === 0) return null;
  return (
    <p className="text-sm text-ink-700">
      <Truck className="mr-1.5 inline size-4 text-brand-600" aria-hidden />
      Delivery total <span className="font-semibold text-ink-950">{formatCurrency(sum)}</span>
      <span className="text-ink-500">
        {" "}
        for {priced} of {count}
        {unpriced > 0 ? " — the rest are not priced yet" : ""}
      </span>
    </p>
  );
}

/**
 * The same three handling questions the ready-for-delivery dialog asks, on the
 * form that creates the order. A manual order is often handed to a driver the
 * same hour, so asking here saves answering it again minutes later.
 */
function HandlingFields({
  row,
  refrigerationFee,
  onChange,
  idSuffix,
  error,
}: {
  row: { requiresRefrigeration: boolean; hasNarcotics: boolean; collectPrescription: boolean; cashToCollect: string };
  refrigerationFee: number;
  onChange: (patch: { requiresRefrigeration?: boolean; hasNarcotics?: boolean; collectPrescription?: boolean; cashToCollect?: string }) => void;
  idSuffix: string;
  error?: string;
}) {
  return (
    <div className="rounded-xl border border-ink-200 bg-ink-50/40 p-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <Checkbox checked={row.requiresRefrigeration} onCheckedChange={(v) => onChange({ requiresRefrigeration: v === true })} />
          <span>
            Needs refrigeration
            {refrigerationFee > 0 ? <span className="ml-1 text-xs text-ink-500">(+{formatCurrency(refrigerationFee)})</span> : null}
          </span>
        </label>
        <label className="flex items-center gap-2">
          <Checkbox checked={row.hasNarcotics} onCheckedChange={(v) => onChange({ hasNarcotics: v === true })} />
          <span>Controlled substance</span>
        </label>
        <label className="flex items-center gap-2">
          <Checkbox checked={row.collectPrescription} onCheckedChange={(v) => onChange({ collectPrescription: v === true })} />
          <span>Collect original prescription</span>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-ink-700">Cash to collect</span>
          <span className="relative w-28">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-500">$</span>
            <Input
              id={`cash-${idSuffix}`}
              type="text"
              inputMode="decimal"
              placeholder="None"
              aria-label="Cash to collect"
              className="h-9 pl-5 text-sm"
              invalid={!!error}
              value={row.cashToCollect}
              onChange={(e) => {
                const next = sanitizeCashInput(e.target.value);
                if (next !== null) onChange({ cashToCollect: next });
              }}
            />
          </span>
        </label>
      </div>
      {error ? <p className="mt-1.5 text-xs text-danger-500">{error}</p> : null}
    </div>
  );
}
