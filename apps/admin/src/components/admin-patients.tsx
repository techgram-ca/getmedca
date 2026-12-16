"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { UserRound } from "lucide-react";
import { formatDateOnly } from "@getmed/core/format";
import type { AdminPatientRow } from "@getmed/core/patients";
import { Button, EmptyState, FilterSelect, Input, Table, TBody, TD, TH, THead, TR, useDebounce } from "@getmed/ui";

/**
 * Support's view of who a pharmacy delivers to. Read-only, and said so on
 * the page above this: the row-level rule grants admin select and nothing
 * more, so there is nothing here to edit with.
 *
 * Filtered through the URL rather than in state, so a support conversation
 * can be handed over as a link — "the Vaughan list, searching 4165551234" —
 * and reloading keeps where you were.
 */
export function AdminPatients({
  rows,
  pharmacies,
  pharmacyId,
  search,
}: {
  rows: AdminPatientRow[];
  pharmacies: { id: string; name: string | null }[];
  pharmacyId: string;
  search: string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [term, setTerm] = useState(search);
  const [pending, start] = useTransition();

  const go = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    start(() => router.push(`/patients?${next.toString()}`));
  };

  // Debounced so a search is one request after the typing stops rather than
  // one per keystroke. The ref keeps the first render from pushing the URL
  // it was just rendered from.
  const debounced = useDebounce(term, 350);
  const applied = useRef(search);
  useEffect(() => {
    if (debounced === applied.current) return;
    applied.current = debounced;
    const next = new URLSearchParams(window.location.search);
    if (debounced) next.set("q", debounced);
    else next.delete("q");
    start(() => router.push(`/patients?${next.toString()}`));
  }, [debounced, router]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect value={pharmacyId} onChange={(v) => go({ pharmacy: v })} label="Pharmacy">
          <option value="">All pharmacies</option>
          {pharmacies.map((p) => (
            <option key={p.id} value={p.id}>{p.name ?? "Unnamed"}</option>
          ))}
        </FilterSelect>
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Name or phone"
          className="max-w-xs"
          aria-label="Search patients"
        />
        {pharmacyId || search ? (
          <Button size="sm" variant="ghost" onClick={() => { setTerm(""); go({ pharmacy: "", q: "" }); }}>
            Clear
          </Button>
        ) : null}
        {pending ? <span className="text-xs text-ink-500">Loading…</span> : null}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<UserRound />}
          title="Nobody on file"
          description="Pharmacies build these lists themselves, as they place orders."
        />
      ) : (
        <Table>
          <THead>
            <TR><TH>Patient</TH><TH>Phone</TH><TH>Born</TH><TH>Last address</TH><TH>Pharmacy</TH><TH>Added</TH></TR>
          </THead>
          <TBody>
            {rows.map((p) => (
              <TR key={p.id}>
                <TD className="font-medium text-ink-950">{p.name}</TD>
                <TD>{p.phone}</TD>
                <TD>{p.dob ? formatDateOnly(p.dob) : "—"}</TD>
                <TD className="text-ink-600">{[p.address_line, p.city, p.postal_code].filter(Boolean).join(", ") || "—"}</TD>
                <TD>{p.pharmacy?.name ?? "—"}</TD>
                <TD className="text-ink-500">{formatDateOnly(p.created_at)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}
