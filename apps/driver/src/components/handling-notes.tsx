import { Pill, Snowflake } from "lucide-react";
import type { Handling } from "@getmed/ui";

export type PickedParcel = {
  bagNumber: number;
  name: string;
  handling: Handling | null;
};

/**
 * What the badges mean, said once, at the counter.
 *
 * The chips on each parcel say which ones are special; this says what to do
 * about them. It appears the moment the parcels are in hand, because that is
 * the last point at which "into the cooler" is still a choice rather than a
 * post-mortem — an hour later, in a warm van, nothing can be done about it.
 *
 * Shown only for what was actually collected: a driver carrying four ordinary
 * parcels is not made to read a rule about narcotics to get on with their day.
 */
export function HandlingNotes({ parcels }: { parcels: PickedParcel[] }) {
  const cold = parcels.filter((p) => p.handling?.requiresRefrigeration);
  const controlled = parcels.filter((p) => p.handling?.hasNarcotics);
  if (cold.length === 0 && controlled.length === 0) return null;

  const bags = (list: PickedParcel[]) =>
    list.length === parcels.length && list.length > 1
      ? "All of these"
      : `Bag ${list.map((p) => p.bagNumber).join(", ")}`;

  return (
    <div className="mt-3 space-y-2">
      {cold.length ? (
        <p className="flex items-start gap-2 rounded-xl bg-info-100 px-3 py-2 text-sm text-blue-900">
          <Snowflake className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong className="font-semibold">{bags(cold)}</strong> {cold.length === 1 ? "is" : "are"} cold storage —
            into the cooler now, not onto the seat.
          </span>
        </p>
      ) : null}
      {controlled.length ? (
        <p className="flex items-start gap-2 rounded-xl bg-warning-100 px-3 py-2 text-sm text-amber-900">
          <Pill className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong className="font-semibold">{bags(controlled)}</strong>{" "}
            {controlled.length === 1 ? "is a controlled substance" : "are controlled substances"} — hand to the patient
            in person. Never left at a door, and photograph their ID at the door.
          </span>
        </p>
      ) : null}
    </div>
  );
}
