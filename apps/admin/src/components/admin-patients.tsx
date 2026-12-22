"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, UserRound } from "lucide-react";
import { formatDateOnly } from "@getmed/core/format";
import type { AdminPatientRow } from "@getmed/core/patients";
import { Button, EmptyState, FilterSelect, Input, Table, TBody, TD, TH, THead, TR } from "@getmed/ui";

const PER_PAGE = 50;

/** Digits only, so 416-555-1234 and (416) 5551234 are the same search. */
const digits = (s: string) => s.replace(/\D+/g, "");

/**
 * Support's view of who a pharmacy delivers to. Read-only, and said so on
 * the page above this: the row-level rule grants admin select and nothing
 * more, so there is nothing here to edit with.
 *
 * The whole list arrives once and every filter is applied here. Support
 * works this screen with a caller on the phone — a name, then a number,
 * then the same number with the dashes left out — and each of those used to
 * be a round trip that redrew the table half a second late. Typing is now
 * free and the page never reloads under them.
 *
 * The URL still carries the filter, written without navigating, so a
 * support conversation can be handed over as a link and a reload lands
 * where it left off.
 */
export function AdminPatients({
  rows,
  pharmacyId,
  search,
}: {
  rows: AdminPatientRow[];
  pharmacyId: string;
  search: string;
}) {
  const [term, setTerm] = useState(search);
  const [pharmacy, setPharmacy] = useState(pharmacyId);
  const [page, setPage] = useState(0);

  // Only the pharmacies that have somebody on this list. The full list of
  // pharmacies put dozens of entries in the dropdown that filtered to an
  // empty table, which reads as a bug in the table.
  const pharmacies = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) {
      if (!seen.has(r.pharmacy_id)) seen.set(r.pharmacy_id, r.pharmacy?.name ?? "Unnamed");
    }
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = term.trim().toLowerCase();
    const qDigits = digits(term);
    return rows.filter((r) => {
      if (pharmacy && r.pharmacy_id !== pharmacy) return false;
      if (!q) return true;
      if (r.name.toLowerCase().includes(q)) return true;
      // A typed number matches the stored one however either is punctuated.
      return qDigits.length > 0 && digits(r.phone).includes(qDigits);
    });
  }, [rows, term, pharmacy]);

  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  // Clamped rather than reset: narrowing the filter while on page 7 should
  // land on the last page that still exists, not throw the reader to page 1.
  const current = Math.min(page, pages - 1);
  const shown = filtered.slice(current * PER_PAGE, current * PER_PAGE + PER_PAGE);

  /** Writes the filter into the URL without asking the server for anything. */
  const remember = (next: { q?: string; pharmacy?: string }) => {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(next)) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    window.history.replaceState(null, "", url);
  };

  const onSearch = (v: string) => {
    setTerm(v);
    setPage(0);
    remember({ q: v });
  };

  const onPharmacy = (v: string) => {
    setPharmacy(v);
    setPage(0);
    remember({ pharmacy: v });
  };

  const clear = () => {
    setTerm("");
    setPharmacy("");
    setPage(0);
    remember({ q: "", pharmacy: "" });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect value={pharmacy} onChange={onPharmacy} label="Pharmacy">
          <option value="">All pharmacies ({pharmacies.length})</option>
          {pharmacies.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </FilterSelect>
        <Input
          value={term}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Name or phone"
          className="max-w-xs"
          aria-label="Search patients"
        />
        {pharmacy || term ? (
          <Button size="sm" variant="ghost" onClick={clear}>
            Clear
          </Button>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<UserRound />}
          title={rows.length === 0 ? "Nobody on file" : "Nobody matches that"}
          description={
            rows.length === 0
              ? "Pharmacies build these lists themselves, as they place orders."
              : "Try a surname, or the last few digits of the phone number."
          }
        />
      ) : (
        <>
          <Table>
            <THead>
              <TR><TH>Patient</TH><TH>Phone</TH><TH>Born</TH><TH>Last address</TH><TH>Pharmacy</TH><TH>Added</TH></TR>
            </THead>
            <TBody>
              {shown.map((p) => (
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
          <Pager
            page={current}
            pages={pages}
            total={filtered.length}
            from={current * PER_PAGE + 1}
            to={current * PER_PAGE + shown.length}
            onGo={setPage}
          />
        </>
      )}
    </div>
  );
}

/**
 * Where you are in the list, and the two moves worth having.
 *
 * No page numbers: with a filtered list they renumber under the reader on
 * every keystroke, and "page 14 of 61" is not something anyone navigates by
 * when the rows are sorted by when they were added.
 */
function Pager({
  page, pages, total, from, to, onGo,
}: {
  page: number;
  pages: number;
  total: number;
  from: number;
  to: number;
  onGo: (p: number) => void;
}) {
  if (pages === 1) {
    return <p className="text-xs text-ink-500">{total === 1 ? "1 patient" : `${total} patients`}</p>;
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-ink-500">
        {from}–{to} of {total}
      </p>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onGo(page - 1)}>
          <ChevronLeft /> Previous
        </Button>
        <span className="text-xs text-ink-500">
          {page + 1} / {pages}
        </span>
        <Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => onGo(page + 1)}>
          Next <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
