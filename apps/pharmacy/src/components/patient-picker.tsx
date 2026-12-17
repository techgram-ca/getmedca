"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Search, UserRound, X } from "lucide-react";
import type { PatientOption } from "@getmed/core/patients";
import { Input, cn, useDebounce } from "@getmed/ui";
import { searchPatientsAction } from "@/lib/actions/patients";

/**
 * Find somebody already on file and fill the order in from them.
 *
 * Searched on the server on every keystroke, debounced, rather than loading
 * the whole list once: a pharmacy with four thousand patients would pay for
 * all of them on every open of this dialog, to match against three letters.
 *
 * Results are replaced, never merged, and each search is tagged — two
 * requests in flight can come back in either order, and the slower one
 * landing last would otherwise show results for a query nobody has on
 * screen any more.
 */
export function PatientPicker({
  id,
  selected,
  onSelect,
  onClear,
}: {
  id?: string;
  selected: PatientOption | null;
  onSelect: (patient: PatientOption) => void;
  onClear: () => void;
}) {
  const [term, setTerm] = useState("");
  // What came back, and which query it answers. Kept together so a result
  // for "ab" is never shown next to a search box reading "abcd": the pair
  // is what decides whether this is ready or still working.
  const [answer, setAnswer] = useState<{ query: string; rows: PatientOption[] } | null>(null);
  const latest = useRef(0);

  const trimmed = term.trim();
  // Two characters before asking: one letter matches most of a list and is
  // never what somebody means.
  const asking = trimmed.length >= 2 && !selected;
  const query = useDebounce(asking ? trimmed : "", 220);

  useEffect(() => {
    if (!query) return;
    const tag = ++latest.current;
    void (async () => {
      const r = await searchPatientsAction(query);
      // Two requests can come back in either order. The slower one landing
      // last would otherwise show results for a query nobody has on screen.
      if (tag !== latest.current) return;
      setAnswer({ query, rows: r.ok ? r.patients : [] });
    })();
  }, [query]);

  const ready = answer?.query === trimmed;
  const results = ready ? answer.rows : [];
  const busy = asking && !ready;

  if (selected) {
    return (
      <div className="flex items-start justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink-950">
            <Check className="size-4 text-brand-700" /> {selected.name}
          </p>
          {/* The address, like the dropdown above it: what confirms this is
              the right person is where the parcel is going, and that is the
              field about to be copied into the order. */}
          <p className="mt-0.5 truncate text-xs text-ink-600">
            {[selected.address_line, selected.city].filter(Boolean).join(", ") || "No address on file"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="shrink-0 cursor-pointer rounded-lg p-1 text-ink-400 hover:bg-white hover:text-ink-700"
          aria-label="Choose a different patient"
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-400" />
      <Input
        id={id}
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder="Search by name or phone"
        className="pl-10"
        aria-label="Search patients"
        autoComplete="off"
      />
      {asking ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-ink-200 bg-white py-1 shadow-card">
          {busy ? (
            <p className="px-4 py-3 text-sm text-ink-500">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-500">
              Nobody on file matches that. Fill in the details below and they will be saved for next time.
            </p>
          ) : (
            results.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelect(p);
                  setTerm("");
                }}
                className={cn(
                  "flex w-full cursor-pointer items-start gap-2.5 px-4 py-2.5 text-left",
                  "hover:bg-brand-50",
                )}
              >
                <UserRound className="mt-0.5 size-4 shrink-0 text-ink-400" />
                {/* Name and address only. A date of birth is for confirming
                    who you are handing a prescription to, not for picking a
                    row out of a list, and a dropdown of them put one on
                    screen for every near-match of a search. */}
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink-900">{p.name}</span>
                  <span className="block truncate text-xs text-ink-500">
                    {[p.address_line, p.city].filter(Boolean).join(", ") || "No address on file"}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
