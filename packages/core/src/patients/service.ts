import type { ServiceClient } from "@getmed/db/service";
import type { PatientRow } from "@getmed/db/types";
import { AppError } from "../errors";

export type PatientInput = {
  name: string;
  phone: string;
  dob?: string | null;
  addressLine?: string | null;
  city?: string | null;
  postalCode?: string | null;
  /** Kept so a repeat order can be priced without re-picking the address. */
  lat?: number | null;
  lng?: number | null;
  /**
   * Whether they agree to SMS updates. True stamps the moment the first time
   * it is given and leaves an earlier stamp alone; false clears it.
   * Undefined says nothing either way, which is what an order placed before
   * this existed means.
   */
  smsConsent?: boolean;
  notes?: string | null;
};

/** What the manual-order dropdown and the patients list both render. */
export type PatientOption = Pick<
  PatientRow,
  | "id" | "name" | "phone" | "dob" | "address_line" | "city" | "postal_code" | "lat" | "lng"
  | "sms_consent_at" | "notes"
>;

export const PATIENT_COLUMNS =
  "id, name, phone, dob, address_line, city, postal_code, lat, lng, sms_consent_at, notes";

/**
 * The key two records have to share to be the same person.
 *
 * The phone and the name together. Case-folded and whitespace-collapsed, so
 * "BHUPINDER,VERMA" typed at a counter and "Bhupinder Verma" typed a month
 * later are one patient. The name is in the key rather than left out of it
 * because a family on one mobile is the commonest delivery there is, and
 * keying on the number alone would give a parent and their adult child one
 * record with one date of birth between them.
 *
 * The two ways this can be wrong are not equal. Too strict leaves a
 * duplicate, which a pharmacy can delete. Too loose makes two people into
 * one, which nobody notices until the wrong prescription is at a door.
 *
 * Must stay in step with the database's unique index on
 * (pharmacy_id, phone, lower(btrim(name))). This is stricter than that
 * index, which does not collapse whitespace inside a name — the safe
 * direction, because savePatient then finds and updates rather than
 * attempting an insert the index would reject.
 */
export function personKey(name: string, phone: string): string {
  // Encoded rather than joined on a separator: any separator can appear
  // inside a value, and two different people would then share a key. On a
  // pipe, ("|b", "a") and ("b", "a|") both read as "a||b".
  return JSON.stringify([phone.trim(), name.trim().replace(/\s+/g, " ").toLowerCase()]);
}

function clean(value: string | null | undefined, max: number): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * A pharmacy's patients, by name.
 *
 * `search` matches a name or a phone. Both because a counter looks people up
 * by whichever they have in front of them: a name read off a prescription, a
 * number read off a caller ID.
 */
export async function listPatients(
  db: ServiceClient,
  pharmacyId: string,
  opts: { search?: string; limit?: number } = {},
): Promise<PatientOption[]> {
  let query = db
    .from("patients")
    .select(PATIENT_COLUMNS)
    .eq("pharmacy_id", pharmacyId)
    .order("name")
    .limit(opts.limit ?? 500);

  const search = opts.search?.trim();
  if (search) {
    // Escaped because a comma or a parenthesis in the search text would
    // otherwise be read as PostgREST filter syntax rather than as something
    // somebody typed. "O'Brien, A" is a name, not three conditions.
    const safe = search.replace(/[,()\\]/g, " ").trim();
    if (safe) query = query.or(`name.ilike.%${safe}%,phone.ilike.%${safe}%`);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function getPatient(db: ServiceClient, pharmacyId: string, id: string): Promise<PatientOption | null> {
  const { data, error } = await db
    .from("patients")
    .select(PATIENT_COLUMNS)
    .eq("pharmacy_id", pharmacyId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/**
 * The row to write, with "not mentioned" and "cleared" kept apart.
 *
 * A field left out of the input is absent from the result; a field sent as
 * an empty string is null. Collapsing the two is how an edit that only
 * meant to fix a phone number wipes the address off the record — the form
 * sends what it changed, and everything it did not send would be read as a
 * deletion.
 */
export function patientPatch(input: PatientInput) {
  const name = clean(input.name, 150);
  const phone = clean(input.phone, 30);
  if (!name) throw new AppError("A patient needs a name");
  if (!phone) throw new AppError("A patient needs a phone number");
  const row: Partial<PatientRow> & { name: string; phone: string } = { name, phone };
  const put = (key: "dob" | "address_line" | "city" | "postal_code" | "notes", value: string | null | undefined, max: number) => {
    if (value === undefined) return;
    row[key] = clean(value, max);
  };
  put("dob", input.dob, 10);
  put("address_line", input.addressLine, 300);
  put("city", input.city, 120);
  put("postal_code", input.postalCode, 10);
  put("notes", input.notes, 1000);
  // The point travels with the address it came from, and only with it: a
  // new address line and a stale coordinate would send a driver to the old
  // door with the new one printed on the bag.
  if (input.addressLine !== undefined) {
    row.lat = input.lat ?? null;
    row.lng = input.lng ?? null;
  }
  // Consent is a thing somebody said at a moment, so it is stamped when
  // given and cleared when withdrawn. Saying nothing is not withdrawal:
  // undefined leaves whatever is on file, which is what an order placed
  // before this field existed means.
  if (input.smsConsent === true) row.sms_consent_at = new Date().toISOString();
  else if (input.smsConsent === false) row.sms_consent_at = null;
  return row;
}

/** The patient already on file for this exact person, if there is one. */
export async function findPatient(
  db: ServiceClient,
  pharmacyId: string,
  name: string,
  phone: string,
): Promise<PatientOption | null> {
  const key = personKey(name, phone);
  const { data, error } = await db
    .from("patients")
    .select(PATIENT_COLUMNS)
    .eq("pharmacy_id", pharmacyId)
    .eq("phone", phone.trim());
  if (error) throw error;
  // Compared here rather than in SQL so the rule lives in one place: the
  // index and this have to agree, and a second expression written in SQL is
  // a second chance to disagree.
  return (data ?? []).find((p) => personKey(p.name, p.phone) === key) ?? null;
}

/**
 * Saves a patient, or updates the one already on file for that person.
 *
 * Matched on the person key rather than refused as a duplicate, because the
 * caller is usually a pharmacist halfway through an order who does not want
 * a validation error — they want the order placed and the record kept
 * current. Blank fields never overwrite filled ones: leaving the date of
 * birth empty on today's order is not a statement that the one on file is
 * wrong.
 */
export async function savePatient(
  db: ServiceClient,
  pharmacyId: string,
  input: PatientInput,
  id?: string,
): Promise<PatientOption> {
  const row = patientPatch(input);

  if (id) {
    const { data, error } = await db
      .from("patients")
      .update(row)
      .eq("id", id)
      .eq("pharmacy_id", pharmacyId)
      .select(PATIENT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new AppError("That patient is no longer on file", 404);
    return data;
  }

  const existing = await findPatient(db, pharmacyId, row.name, row.phone);
  if (existing) {
    const patch: Partial<PatientRow> = { name: row.name };
    for (const key of ["dob", "address_line", "city", "postal_code", "notes"] as const) {
      // Only a filled value. On this path the caller is placing an order,
      // not editing a record: leaving the date of birth blank today is not
      // a statement that the one on file is wrong.
      if (row[key]) patch[key] = row[key];
    }
    // The point moves with its address or not at all, and as a pair. Copying
    // them separately, or onto an address line that did not also change, is
    // how a record ends up naming one door and pointing at another.
    if (patch.address_line) {
      patch.lat = row.lat ?? null;
      patch.lng = row.lng ?? null;
    }
    // On this path the caller is placing an order, not editing a record.
    // Consent given today is recorded only if there is none already — the
    // date that matters is the first one — and consent NOT given today
    // never revokes what is on file, because an unticked box on one order
    // is not somebody withdrawing.
    if (row.sms_consent_at && !existing.sms_consent_at) patch.sms_consent_at = row.sms_consent_at;
    const { data, error } = await db
      .from("patients")
      .update(patch)
      .eq("id", existing.id)
      .select(PATIENT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    return data ?? existing;
  }

  const { data, error } = await db
    .from("patients")
    .insert({ pharmacy_id: pharmacyId, ...row })
    .select(PATIENT_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError("Could not save the patient");
  return data;
}

export async function deletePatient(db: ServiceClient, pharmacyId: string, id: string): Promise<void> {
  const { error } = await db.from("patients").delete().eq("id", id).eq("pharmacy_id", pharmacyId);
  if (error) throw error;
}


/**
 * One row of the admin's read-only list.
 *
 * Deliberately narrower than PatientOption: the whole list crosses the wire
 * to be filtered in the browser, so it carries what the table draws and
 * nothing else. Notes and consent timestamps are patient data that this
 * screen never shows, and data that is not sent cannot leak from a page
 * left open on a support desk.
 */
export type AdminPatientRow = {
  id: string;
  name: string;
  phone: string;
  dob: string | null;
  address_line: string | null;
  city: string | null;
  postal_code: string | null;
  pharmacy_id: string;
  pharmacy: { name: string | null } | null;
  created_at: string;
};

const ADMIN_PATIENT_COLUMNS = "id, name, phone, dob, address_line, city, postal_code";

/** How many rows the browser is asked to hold. Beyond this the page says so. */
export const ADMIN_PATIENT_LIMIT = 5_000;

/** What one request can return, whatever we ask for. */
const PAGE = 1_000;

/**
 * Every patient across every pharmacy, in one go, for support.
 *
 * Read-only by design and by policy: the row-level rule grants admin select
 * and nothing else. A patient record belongs to the pharmacy that built it,
 * and an admin editing one behind the counter's back is a correction nobody
 * there would know had happened.
 *
 * Returned whole rather than filtered, because the filtering happens in the
 * browser: support types a phone number, reads the row, types another. Each
 * of those was a round trip, and a list that redraws half a second after
 * every keystroke is one people stop typing into.
 *
 * Fetched in ranges because PostgREST caps a response at a thousand rows
 * and does not say so — a cap that would quietly halve the list. The second
 * sort key is load-bearing: two patients added in the same second would
 * otherwise order differently between one range and the next, and a row can
 * only be duplicated on one page by being missing from another.
 */
export async function listAllPatients(
  db: ServiceClient,
  opts: { limit?: number } = {},
): Promise<{ rows: AdminPatientRow[]; truncated: boolean }> {
  const ceiling = opts.limit ?? ADMIN_PATIENT_LIMIT;
  const target = ceiling + 1;
  const rows: AdminPatientRow[] = [];

  for (let from = 0; from < target; from += PAGE) {
    const to = Math.min(from + PAGE, target) - 1;
    const { data, error } = await db
      .from("patients")
      .select(`${ADMIN_PATIENT_COLUMNS}, pharmacy_id, created_at, pharmacy:pharmacies(name)`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (error) throw error;
    const got = (data ?? []) as unknown as AdminPatientRow[];
    rows.push(...got);
    if (got.length < to - from + 1) break;
  }

  return { rows: rows.slice(0, ceiling), truncated: rows.length > ceiling };
}

