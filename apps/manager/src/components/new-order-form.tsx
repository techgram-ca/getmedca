"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Info } from "lucide-react";
import { AddressAutocomplete, Alert, Button, Field, Input, PhoneInput, Select, Switch, Textarea, toast, type AddressValue } from "@getmed/ui";
import { BackLink } from "@/components/back-link";
import { createOrderForPharmacy } from "@/lib/actions/orders";
import { sanitizeCashInput } from "@getmed/core/validation";

type Pharmacy = { id: string; name: string | null; city: string | null };

const EMPTY: AddressValue = { line: "", city: null, postalCode: null, lat: null, lng: null };

/**
 * Raising an order for a pharmacy.
 *
 * The price is typed. There is no zone picker and no quote: this exists for
 * trips the engine cannot price — a redelivery to an address the pharmacy
 * never quoted on, starting from wherever the driver got to.
 */
export function NewOrderForm({ pharmacies }: { pharmacies: Pharmacy[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [pharmacyId, setPharmacyId] = useState("");
  const [orderType, setOrderType] = useState<"new" | "transfer">("new");
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [addressText, setAddressText] = useState("");
  const [address, setAddress] = useState<AddressValue>(EMPTY);
  const [notes, setNotes] = useState("");
  const [fee, setFee] = useState("");
  const [cold, setCold] = useState(false);
  const [narcotics, setNarcotics] = useState(false);
  const [cash, setCash] = useState("");
  const [reason, setReason] = useState("");

  // Typed but never picked from the list: the coordinates are missing, so the
  // delivery would be on the board and off the map. Allowed, but said.
  const addressPicked = address.lat != null && address.lng != null && address.line === addressText;

  const submit = () =>
    start(async () => {
      const r = await createOrderForPharmacy({
        pharmacyId,
        orderType,
        patientName,
        patientPhone,
        address: addressPicked ? address : { ...EMPTY, line: addressText.trim() },
        deliveryNotes: notes,
        deliveryFee: Number(fee),
        requiresRefrigeration: cold,
        hasNarcotics: narcotics,
        cashToCollect: cash.trim() === "" ? null : Number(cash),
        reason,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Order raised and ready for a driver");
      router.push("/");
      router.refresh();
    });

  const feeValid = fee.trim() !== "" && Number.isFinite(Number(fee)) && Number(fee) >= 0;
  const ready = pharmacyId && patientName.trim() && patientPhone.trim() && addressText.trim() && feeValid && reason.trim().length >= 4;

  return (
    <div className="p-3">
      <BackLink href="/" label="Back to the board" className="mb-2" />

      <form
        className="surface space-y-4 p-4"
        onSubmit={(e) => { e.preventDefault(); if (ready) submit(); }}
      >
        <div>
          <h1 className="text-lg font-semibold text-ink-950">Raise an order</h1>
          <p className="mt-1 text-sm text-ink-500">
            For a pharmacy, by GetMed. It goes straight to the board ready for a driver, and the pharmacy is billed
            the price you enter.
          </p>
        </div>

        <Field label="Pharmacy" htmlFor="pharmacy" required>
          <Select id="pharmacy" value={pharmacyId} onChange={(e) => setPharmacyId(e.target.value)} required>
            <option value="">Choose a pharmacy…</option>
            {pharmacies.map((p) => (
              <option key={p.id} value={p.id}>{p.name ?? "Pharmacy"}{p.city ? ` — ${p.city}` : ""}</option>
            ))}
          </Select>
        </Field>

        <Field label="Type" htmlFor="type">
          <Select id="type" value={orderType} onChange={(e) => setOrderType(e.target.value as "new" | "transfer")}>
            <option value="new">New prescription</option>
            <option value="transfer">Transfer</option>
          </Select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Patient name" htmlFor="pname" required>
            <Input id="pname" value={patientName} onChange={(e) => setPatientName(e.target.value)} required />
          </Field>
          <Field label="Patient phone" htmlFor="pphone" required>
            <PhoneInput id="pphone" value={patientPhone} onChange={(e) => setPatientPhone(e.target.value)} required />
          </Field>
        </div>

        <Field label="Delivery address" htmlFor="addr" required hint="Pick from the list so it appears on the map.">
          <AddressAutocomplete
            id="addr"
            value={addressText}
            onChange={setAddressText}
            onSelect={(v) => { setAddress(v); setAddressText(v.line); }}
            placeholder="Where it is going"
          />
        </Field>
        {addressText.trim() && !addressPicked ? (
          <Alert tone="warning">
            That address was typed rather than chosen from the list, so it has no map location. The delivery still
            works and still shows on the board — it just will not have a pin.
          </Alert>
        ) : null}

        <Field label="Notes for the driver" htmlFor="notes" optional>
          <Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Buzzer, back entrance, leave with…" />
        </Field>

        <Field
          label="Delivery price"
          htmlFor="fee"
          required
          hint="Typed, not calculated — this trip is not one the pricing engine can work out. The pharmacy is billed this amount."
        >
          <Input id="fee" type="number" inputMode="decimal" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" required />
        </Field>

        <div className="rounded-xl border border-ink-200 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Handling</p>
          <div className="mt-2 space-y-2.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <Switch checked={cold} onCheckedChange={setCold} /> Needs cold chain
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <Switch checked={narcotics} onCheckedChange={setNarcotics} /> Contains narcotics
            </label>
          </div>
          <Field label="Cash to collect" htmlFor="cash" optional className="mt-3">
            <Input
              id="cash"
              type="text"
              inputMode="decimal"
              value={cash}
              onChange={(e) => {
                const next = sanitizeCashInput(e.target.value);
                if (next !== null) setCash(next);
              }}
              placeholder="Nothing to collect"
            />
          </Field>
        </div>

        <Field
          label="Why GetMed is raising this"
          htmlFor="reason"
          required
          hint="Kept against the order. It is what answers a disputed charge months from now."
        >
          <Textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Patient called after a failed delivery and asked for a different address" required />
        </Field>

        <Alert tone="info">
          <span className="flex items-start gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <span>The pharmacy sees this on their invoice marked as raised by GetMed, not entered by them.</span>
          </span>
        </Alert>

        <Button type="submit" size="lg" className="w-full" disabled={!ready} loading={pending} loadingText="Raising…">
          Raise the order
        </Button>
      </form>
    </div>
  );
}
