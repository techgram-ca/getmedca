"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { formatDateOnly, nationalDigits } from "@getmed/core/format";
import type { PatientOption } from "@getmed/core/patients";
import { AddressAutocomplete, Alert, Button, Card, CardContent, Checkbox, Dialog, DialogContent, EmptyState, Field, FormError, Input, isPhoneComplete, PHONE_HINT, PhoneInput, Textarea, toast, type AddressValue } from "@getmed/ui";
import { deletePatientAction, savePatientAction } from "@/lib/actions/patients";

type Draft = {
  id?: string;
  name: string;
  phone: string;
  dob: string;
  /** What is in the box. Only what was picked from the list is kept. */
  addressText: string;
  address: AddressValue | null;
  smsConsent: boolean;
  notes: string;
};

const blank = (): Draft => ({ name: "", phone: "", dob: "", addressText: "", address: null, smsConsent: false, notes: "" });

const toDraft = (p: PatientOption): Draft => ({
  id: p.id,
  name: p.name,
  phone: nationalDigits(p.phone),
  dob: p.dob ?? "",
  addressText: [p.address_line, p.city, p.postal_code].filter(Boolean).join(", "),
  // What is on file came from a picked address once; re-opening the form
  // does not re-pick it, so leaving this null means an untouched address is
  // sent back unchanged below rather than being half-rewritten.
  address: null,
  smsConsent: p.sms_consent_at != null,
  notes: p.notes ?? "",
});

export function PatientsManager({ patients }: { patients: PatientOption[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<PatientOption | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Filtered here rather than on the server: the page already has the whole
  // list, and a round trip per keystroke would be slower than the typing.
  // The dropdown in the order form searches the server because it starts
  // with nothing loaded.
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter((p) => p.name.toLowerCase().includes(q) || p.phone.includes(q));
  }, [patients, filter]);

  const save = () =>
    start(async () => {
      if (!editing) return;
      setError(null);
      const picked = editing.address;
      const r = await savePatientAction({
        id: editing.id,
        name: editing.name,
        phone: editing.phone,
        dob: editing.dob,
        // Only a picked address is sent. Typing into the box without
        // choosing leaves the saved address alone rather than replacing a
        // good one with free text nobody can route to.
        ...(picked
          ? {
              addressLine: picked.line,
              city: picked.city ?? "",
              postalCode: picked.postalCode ?? "",
              lat: picked.lat ?? null,
              lng: picked.lng ?? null,
            }
          : editing.addressText.trim() === ""
            ? { addressLine: "", city: "", postalCode: "", lat: null, lng: null }
            : {}),
        smsConsent: editing.smsConsent,
        notes: editing.notes,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(editing.id ? "Patient updated" : "Patient saved");
      setEditing(null);
      router.refresh();
    });

  const remove = () =>
    start(async () => {
      if (!removing) return;
      const r = await deletePatientAction(removing.id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Patient removed");
      setRemoving(null);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find by name or phone"
          className="max-w-xs"
          aria-label="Find a patient"
        />
        <Button onClick={() => { setError(null); setEditing(blank()); }}><Plus /> Add patient</Button>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<UserRound />}
          title={patients.length === 0 ? "Nobody on file yet" : `Nothing matches “${filter}”`}
          description={
            patients.length === 0
              ? "Add somebody here, or place an order for a new patient and they are saved automatically."
              : undefined
          }
        />
      ) : (
        <div className="space-y-2">
          {visible.map((p) => (
            <Card key={p.id}>
              <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div className="min-w-0">
                  <p className="font-semibold text-ink-950">{p.name}</p>
                  <p className="text-sm text-ink-600">
                    {p.phone}
                    {p.dob ? <span className="text-ink-400"> · born {formatDateOnly(p.dob)}</span> : null}
                  </p>
                  {p.address_line ? (
                    <p className="mt-0.5 text-xs text-ink-500">
                      {[p.address_line, p.city, p.postal_code].filter(Boolean).join(", ")}
                    </p>
                  ) : null}
                  {p.notes ? <p className="mt-1 text-xs italic text-ink-500">{p.notes}</p> : null}
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="ghost" onClick={() => { setError(null); setEditing(toDraft(p)); }}>
                    <Pencil /> Edit
                  </Button>
                  <Button size="sm" variant="ghost" className="text-danger-500" onClick={() => setRemoving(p)}>
                    <Trash2 /> Remove
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent
          title={editing?.id ? "Edit patient" : "Add patient"}
          description="Only the name and phone are needed. The rest is filled in for you the next time you order for them."
        >
          {editing ? (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <FormError message={error} title="Patient not saved" />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" htmlFor="p-name" required>
                  <Input id="p-name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus maxLength={150} />
                </Field>
                <Field label="Mobile phone" htmlFor="p-phone" required hint={PHONE_HINT}>
                  <PhoneInput
                    id="p-phone"
                    value={editing.phone}
                    onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                  />
                </Field>
                <Field label="Date of birth" htmlFor="p-dob" optional>
                  <Input id="p-dob" type="date" value={editing.dob} onChange={(e) => setEditing({ ...editing, dob: e.target.value })} />
                </Field>
                {/* Picked from the list, never typed. City and postal code
                    come with it, so asking for them separately only created
                    a way for the three to disagree — and an address that
                    cannot be priced or routed is one a driver cannot find. */}
                <Field
                  label="Address"
                  htmlFor="p-address"
                  optional
                  className="sm:col-span-2"
                  // Instruction until it is done, confirmation afterwards. A
                  // standing "choose from the suggestions" reads as a
                  // complaint to somebody who just did.
                  hint={
                    editing.address
                      ? "Picked — a driver gets this exact location."
                      : editing.id && editing.addressText
                        ? "On file already. Pick it again only if it has changed."
                        : "Choose from the suggestions so it matches what a driver is given."
                  }
                >
                  <AddressAutocomplete
                    id="p-address"
                    value={editing.addressText}
                    onChange={(t) => setEditing({ ...editing, addressText: t, address: null })}
                    onSelect={(a) => setEditing({ ...editing, addressText: a.full ?? a.line, address: a })}
                    placeholder="Street address, city"
                  />
                </Field>
              </div>
              {/* Kept on the patient so the next order starts from what
                  they already said, instead of asking again every time. */}
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-200 p-3 text-sm">
                <Checkbox
                  checked={editing.smsConsent}
                  onCheckedChange={(v) => setEditing({ ...editing, smsConsent: v === true })}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium text-ink-900">Agreed to delivery updates by text</span>
                  <span className="mt-0.5 block text-ink-500">
                    They said GetMed may text them about deliveries on this number. Leave unticked until they have.
                  </span>
                </span>
              </label>
              <Field label="Notes" htmlFor="p-notes" optional hint="For your counter. Never write clinical details here.">
                <Textarea id="p-notes" rows={2} value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} maxLength={1000} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                <Button type="submit" loading={pending} loadingText="Saving…" disabled={editing.name.trim().length < 2 || !isPhoneComplete(editing.phone)}>
                  Save patient
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent title={`Remove ${removing?.name ?? ""}?`}>
          <Alert tone="info">
            Their past orders stay exactly as they are — this only takes them out of the dropdown.
          </Alert>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button variant="danger" loading={pending} loadingText="Removing…" onClick={remove}><Trash2 /> Remove</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
