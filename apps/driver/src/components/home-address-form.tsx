"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { House } from "lucide-react";
import { AddressAutocomplete, Alert, Button, toast, type AddressValue } from "@getmed/ui";
import { setHomeAddress } from "@/lib/actions/route";

/**
 * Where the driver's day starts and ends.
 *
 * Only an address picked from the list is accepted, because this one is
 * measured from rather than read: a typed street with no coordinates would
 * silently drop out of every route calculation.
 */
export function HomeAddressForm({ current }: { current: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState(current ?? "");
  const [picked, setPicked] = useState<AddressValue | null>(null);

  const save = () =>
    start(async () => {
      if (!picked?.lat || !picked.lng) return;
      const r = await setHomeAddress({ label: picked.line, lat: picked.lat, lng: picked.lng });
      if (!r.ok) {
        toast.error(r.error ?? "Could not save that");
        return;
      }
      setPicked(null);
      toast.success("Saved");
      router.refresh();
    });

  return (
    <div className="space-y-3">
      <AddressAutocomplete
        id="home"
        value={text}
        onChange={(t) => { setText(t); setPicked(null); }}
        onSelect={(v) => { setPicked(v); setText(v.line); }}
        placeholder="Search your address"
      />
      {!current ? (
        <Alert tone="warning">
          Without this, your route has nowhere to start from and the round&apos;s total distance is only measured
          between stops.
        </Alert>
      ) : null}
      <Button className="w-full" disabled={!picked} loading={pending} loadingText="Saving…" onClick={save}>
        <House /> {current ? "Update home address" : "Save home address"}
      </Button>
      <p className="text-xs text-ink-400">
        Used as the start and end of your route. You can still change either end for a single day on the Route tab.
      </p>
    </div>
  );
}
