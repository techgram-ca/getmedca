"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePharmacy } from "@getmed/core/auth";
import { pharmacySlug } from "@getmed/core/format";
import { SIGNUP_DEFAULT_HOURS } from "@getmed/core/hours";
import { SIGNUP_STEPS } from "@getmed/core/validation";
import type { Json, TablesUpdate } from "@getmed/db/types";
import { pharmacistSchema, phoneSchema, serviceSchema, signupIssuesSchema, signupStep1Schema, signupStep2Schema, signupStep5Schema, signupStep6Schema, themeColorSchema } from "@getmed/core/validation";

type R = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): R => ({ ok: false, error: e instanceof z.ZodError ? (e.issues[0]?.message ?? "Invalid input") : e instanceof Error ? e.message : "Failed" });

function point(lat?: number | null, lng?: number | null) {
  return lat != null && lng != null ? `SRID=4326;POINT(${lng} ${lat})` : undefined;
}

// ---------------- Signup wizard autosave ----------------
export async function saveStep1(input: unknown): Promise<R> {
  try {
    const d = signupStep1Schema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const { error } = await db.from("pharmacies").update({
      name: d.name, address_line: d.addressLine, city: d.city || null, postal_code: d.postalCode || null,
      phone: d.phone, email: d.email, location: point(d.lat, d.lng) ?? null, signup_step: Math.max(2, pharmacy.signup_step),
    }).eq("id", pharmacy.id);
    if (error) throw error;
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function saveStep2(input: unknown, licenseDocPath: string | null): Promise<R> {
  try {
    const d = signupStep2Schema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const patch: TablesUpdate<"pharmacies"> = {
      license_number: d.licenseNumber, license_college: d.licenseCollege, pic_name: d.picName, pic_license_number: d.picLicenseNumber,
      signup_step: Math.max(3, pharmacy.signup_step),
    };
    if (licenseDocPath) patch.license_doc_path = licenseDocPath;
    const { error } = await db.from("pharmacies").update(patch).eq("id", pharmacy.id);
    if (error) throw error;
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function saveStep5(input: unknown): Promise<R> {
  try {
    const d = signupStep5Schema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const { error } = await db.from("pharmacies").update({
      hours: d.hours, delivery_radius_km: d.deliveryRadiusKm ?? null, estimated_delivery_time: d.estimatedDeliveryTime || null,
      offers_delivery: d.offersDelivery, offers_transfer: d.offersTransfer, offers_consultation: d.offersConsultation,
      accepted_insurance: d.acceptedInsurance, accessibility_notes: d.accessibilityNotes || null, signup_step: Math.max(6, pharmacy.signup_step),
    }).eq("id", pharmacy.id);
    if (error) throw error;
    await saveIssues(db, pharmacy.id, d.issueIds, d.issuePrices);
    return { ok: true };
  } catch (e) { return fail(e); }
}

/** Replaces the pharmacy's topics and their prices. A missing price means no fee. */
async function saveIssues(
  db: Awaited<ReturnType<typeof requirePharmacy>>["db"],
  pharmacyId: string,
  issueIds: string[],
  prices: Record<string, number | null>,
) {
  await db.from("pharmacy_issues").delete().eq("pharmacy_id", pharmacyId);
  if (!issueIds.length) return;
  const rows = issueIds.map((issue_id) => ({ pharmacy_id: pharmacyId, issue_id, price: prices[issue_id] ?? null }));
  const { error } = await db.from("pharmacy_issues").insert(rows);
  if (error) throw error;
}

export async function saveStep6(input: unknown): Promise<R> {
  try {
    const d = signupStep6Schema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const patch: TablesUpdate<"pharmacies"> = { tagline: d.tagline || null, bio: d.bio || null, signup_step: Math.max(7, pharmacy.signup_step) };
    if (d.logoPath !== undefined) patch.logo_path = d.logoPath;
    if (d.coverPath !== undefined) patch.cover_path = d.coverPath;
    if (d.themeColor !== undefined) patch.theme_color = d.themeColor;
    const { error } = await db.from("pharmacies").update(patch).eq("id", pharmacy.id);
    if (error) throw error;
    return { ok: true };
  } catch (e) { return fail(e); }
}

/**
 * Replaces the pharmacy's consultation topics and settles whether it offers
 * consultations at all. Shared by the signup step and the Pharmacists tab.
 *
 * Offering consultations is no longer a switch a pharmacy sets: picking topics
 * is the decision, and picking none is how a pharmacy says it does not do them.
 * One fact in the UI instead of two that could disagree.
 *
 * A topic is also a promise that a pharmacist will call the patient back, so
 * one has to be on file. Both screens check before letting you save; this is
 * the check that actually holds.
 */
async function putIssues(input: unknown) {
  const d = signupIssuesSchema.parse(input);
  const { pharmacy, db } = await requirePharmacy();
  if (d.issueIds.length > 0) {
    const { count } = await db.from("pharmacists").select("id", { count: "exact", head: true }).eq("pharmacy_id", pharmacy.id);
    if ((count ?? 0) === 0) throw new Error("Add at least one pharmacist, or remove your consultation topics");
  }
  await saveIssues(db, pharmacy.id, d.issueIds, d.issuePrices);
  return { pharmacy, db, offersConsultation: d.issueIds.length > 0 };
}

export async function saveSignupIssues(input: unknown): Promise<R> {
  try {
    const { pharmacy, db, offersConsultation } = await putIssues(input);
    const { error } = await db
      .from("pharmacies")
      .update({ offers_consultation: offersConsultation, signup_step: Math.max(3, pharmacy.signup_step) })
      .eq("id", pharmacy.id);
    if (error) throw error;
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function saveConsultationTopics(input: unknown): Promise<R> {
  try {
    const { pharmacy, db, offersConsultation } = await putIssues(input);
    const { error } = await db.from("pharmacies").update({ offers_consultation: offersConsultation }).eq("id", pharmacy.id);
    if (error) throw error;
    revalidatePath("/profile/pharmacists");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function advanceStep(step: number): Promise<R> {
  const { pharmacy, db } = await requirePharmacy();
  await db.from("pharmacies").update({ signup_step: Math.max(step, pharmacy.signup_step) }).eq("id", pharmacy.id);
  return { ok: true };
}

export async function submitSignup(): Promise<R> {
  try {
    const { pharmacy, db } = await requirePharmacy();
    const { data: p } = await db.from("pharmacies").select("name, address_line, postal_code, phone, hours, slug").eq("id", pharmacy.id).single();
    if (!p?.name || !p.address_line || !p.phone) return { ok: false, error: "Complete your business basics first" };

    // Licensing is verified by GetMed out of band rather than collected here —
    // asking a pharmacy to find its accreditation certificate was the step
    // registrations died on.
    const [{ count: issueCount }, { count: pharmacistCount }] = await Promise.all([
      db.from("pharmacy_issues").select("issue_id", { count: "exact", head: true }).eq("pharmacy_id", pharmacy.id),
      db.from("pharmacists").select("id", { count: "exact", head: true }).eq("pharmacy_id", pharmacy.id),
    ]);
    const offersConsultation = (issueCount ?? 0) > 0;
    if (offersConsultation && (pharmacistCount ?? 0) === 0) {
      return { ok: false, error: "Add at least one pharmacist, or remove your consultation topics" };
    }
    // Set once, at submission, and never regenerated: a public URL that moves
    // when someone edits an address is a dead link everywhere it was shared.
    let slug = p.slug ?? pharmacySlug(p.name, p.postal_code);
    if (!p.slug) {
      // Two branches can share a postal code, and a pharmacy with no usable one
      // falls back to its name alone, so a tie is still possible.
      const { data: clash } = await db.from("pharmacies").select("id").eq("slug", slug).neq("id", pharmacy.id).maybeSingle();
      if (clash) slug = `${slug}-${pharmacy.id.slice(0, 4)}`;
    }
    // Everything signup no longer asks for gets a sensible default here, so the
    // row is complete whether or not the pharmacy ever opens its profile page.
    // Hours are asked for now, so this is only the net under a row that
    // reached the end with none — it never overwrites what was chosen.
    const hasHours = p.hours && Object.keys(p.hours as object).length > 0;
    const { error } = await db.from("pharmacies").update({
      slug,
      submitted_at: new Date().toISOString(),
      status: "pending",
      signup_step: SIGNUP_STEPS,
      hours: hasHours ? p.hours : (SIGNUP_DEFAULT_HOURS as unknown as Json),
      offers_delivery: true,
      offers_transfer: true,
      offers_consultation: offersConsultation,
    }).eq("id", pharmacy.id);
    if (error) throw error;
    return { ok: true };
  } catch (e) { return fail(e); }
}

// ---------------- Profile editing (post-signup) ----------------
/**
 * Only what the profile form still edits.
 *
 * The service switches, delivery radius, delivery time, accepted insurance and
 * accessibility notes came off that form, and they came out of here with it:
 * a column no screen edits should not be writable by a request that claims to
 * be a profile save. The columns stay, and the public page still reads them.
 */
const profileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  email: z.string().trim().email(),
  addressLine: z.string().trim().min(5).max(200),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  postalCode: z.string().trim().max(10).optional().or(z.literal("")),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  tagline: z.string().trim().max(120).optional().or(z.literal("")),
  bio: z.string().trim().max(2000).optional().or(z.literal("")),
  logoPath: z.string().max(300).nullable().optional(),
  coverPath: z.string().max(300).nullable().optional(),
  themeColor: themeColorSchema,
});

export async function saveProfile(input: unknown): Promise<R> {
  try {
    const d = profileSchema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const patch: TablesUpdate<"pharmacies"> = {
      name: d.name, phone: d.phone, email: d.email, address_line: d.addressLine, city: d.city || null, postal_code: d.postalCode || null,
      tagline: d.tagline || null, bio: d.bio || null, theme_color: d.themeColor ?? null,
      // Delivery and transfers are what being on GetMed means, which is why
      // signup no longer asks and the profile form no longer offers a switch.
      // Asserted rather than left alone so a pharmacy that switched one off
      // back when the form had the toggles is not stuck off with nothing in
      // the UI able to turn it back on.
      offers_delivery: true,
      offers_transfer: true,
    };
    const loc = point(d.lat, d.lng);
    if (loc) patch.location = loc;
    if (d.logoPath !== undefined) patch.logo_path = d.logoPath;
    if (d.coverPath !== undefined) patch.cover_path = d.coverPath;
    const { error } = await db.from("pharmacies").update(patch).eq("id", pharmacy.id);
    if (error) throw error;
    revalidatePath("/profile");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function saveHours(hours: unknown): Promise<R> {
  try {
    const d = signupStep5Schema.shape.hours.parse(hours);
    const { pharmacy, db } = await requirePharmacy();
    const { error } = await db.from("pharmacies").update({ hours: d }).eq("id", pharmacy.id);
    if (error) throw error;
    revalidatePath("/profile/hours");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function upsertService(input: unknown): Promise<R> {
  try {
    const d = serviceSchema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const row = { pharmacy_id: pharmacy.id, name: d.name, description: d.description || null, price: d.price ?? null, duration_minutes: d.durationMinutes ?? null };
    const { error } = d.id
      ? await db.from("pharmacy_services").update(row).eq("id", d.id).eq("pharmacy_id", pharmacy.id)
      : await db.from("pharmacy_services").insert(row);
    if (error) throw error;
    revalidatePath("/profile/services");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function deleteService(id: string): Promise<R> {
  const { pharmacy, db } = await requirePharmacy();
  await db.from("pharmacy_services").delete().eq("id", id).eq("pharmacy_id", pharmacy.id);
  revalidatePath("/profile/services");
  return { ok: true };
}

export async function upsertPharmacist(input: unknown): Promise<R> {
  try {
    const d = pharmacistSchema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    if (d.isMain) await db.from("pharmacists").update({ is_main: false }).eq("pharmacy_id", pharmacy.id);
    const row: TablesUpdate<"pharmacists"> & { pharmacy_id: string; name: string } = {
      pharmacy_id: pharmacy.id, name: d.name, credentials: d.credentials || null, years_experience: d.yearsExperience ?? null,
      bio: d.bio || null, languages: d.languages, is_main: d.isMain,
    };
    if (d.photoPath !== undefined) row.photo_path = d.photoPath;
    const { error } = d.id
      ? await db.from("pharmacists").update(row).eq("id", d.id).eq("pharmacy_id", pharmacy.id)
      : await db.from("pharmacists").insert(row);
    if (error) throw error;
    revalidatePath("/profile/pharmacists");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function deletePharmacist(id: string): Promise<R> {
  const { pharmacy, db } = await requirePharmacy();
  await db.from("pharmacists").delete().eq("id", id).eq("pharmacy_id", pharmacy.id);
  revalidatePath("/profile/pharmacists");
  return { ok: true };
}

const notifySchema = z.object({ notifySms: z.boolean(), notifyEmail: z.boolean(), notifySound: z.boolean() });
export async function saveNotificationPrefs(input: unknown): Promise<R> {
  try {
    const d = notifySchema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const { error } = await db.from("pharmacies").update({ notify_sms: d.notifySms, notify_email: d.notifyEmail, notify_sound: d.notifySound }).eq("id", pharmacy.id);
    if (error) throw error;
    revalidatePath("/settings");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function setSelfPaused(paused: boolean): Promise<R> {
  const { pharmacy, db } = await requirePharmacy();
  if (paused) {
    await db.from("pharmacies").update({ status: "inactive", inactive_reason: "Paused by pharmacy" }).eq("id", pharmacy.id).eq("status", "approved");
  } else {
    await db.from("pharmacies").update({ status: "approved", inactive_reason: null }).eq("id", pharmacy.id).eq("status", "inactive").eq("inactive_reason", "Paused by pharmacy");
  }
  revalidatePath("/settings");
  return { ok: true };
}

const notificationEmailSchema = z.object({ email: z.string().trim().email("Enter a valid email address") });

/**
 * Changes where order alerts are sent.
 *
 * Not the sign-in address — this one is usually a shared shop inbox, and the
 * two being allowed to differ is the point. Changing it needs no confirmation
 * because it grants nothing: the worst a typo does is stop alerts arriving,
 * which the pharmacy notices and fixes.
 */
export async function saveNotificationEmail(input: unknown): Promise<R> {
  try {
    const d = notificationEmailSchema.parse(input);
    const { pharmacy, db } = await requirePharmacy();
    const { error } = await db.from("pharmacies").update({ email: d.email }).eq("id", pharmacy.id);
    if (error) throw error;
    revalidatePath("/settings");
    revalidatePath("/profile");
    return { ok: true };
  } catch (e) { return fail(e); }
}
