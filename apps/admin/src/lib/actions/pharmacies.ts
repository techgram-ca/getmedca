"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@getmed/core/auth";
import { countZoneAreas } from "@getmed/core/pricing";
import { sendEmail } from "@getmed/core/notifications";

type R = { ok: true } | { ok: false; error: string };

export async function setPharmacyStatus(pharmacyId: string, status: "approved" | "inactive" | "rejected", reason?: string): Promise<R> {
  const { db } = await requireAdmin();
  const { data: p } = await db.from("pharmacies").select("email, name").eq("id", pharmacyId).maybeSingle();
  if (!p) return { ok: false, error: "Pharmacy not found" };
  // An approved pharmacy takes live orders, and an untagged one would have
  // every delivery priced by distance instead of by the cities it was sold.
  if (status === "approved" && (await countZoneAreas(db, pharmacyId)) === 0) {
    return { ok: false, error: "Tag this pharmacy's delivery cities before approving it — without them every order is priced by distance." };
  }
  const patch =
    status === "approved"
      ? { status: "approved" as const, approved_at: new Date().toISOString(), inactive_reason: null, rejected_reason: null }
      : status === "inactive"
        ? { status: "inactive" as const, inactive_reason: reason ?? "Set inactive by GetMed" }
        : { status: "pending" as const, submitted_at: null, rejected_reason: reason ?? "Application not approved" };
  const { error } = await db.from("pharmacies").update(patch).eq("id", pharmacyId);
  if (error) return { ok: false, error: error.message };
  // Approval sends nothing. The welcome that actually goes out is written by
  // hand, per pharmacy, after the call that approves them — and a terse
  // automatic "your listing is live" landing first made that one read as a
  // duplicate. Going inactive and being turned down still send, because
  // nobody writes those by hand and a pharmacy is owed the reason.
  if (p.email && status !== "approved") {
    const subject = status === "inactive" ? "Your GetMed listing has been set inactive" : "Your GetMed application needs attention";
    const body = `Hi ${p.name},\n\n${status === "inactive" ? "Your listing has been set inactive" : "We could not approve your application"}: ${reason ?? ""}\n\nPlease contact GetMed support if you have questions.`;
    await sendEmail(p.email, subject, body).catch(() => undefined);
  }
  revalidatePath("/pharmacies");
  revalidatePath(`/pharmacies/${pharmacyId}`);
  return { ok: true };
}

/**
 * Takes an approved pharmacy in or out of patient search.
 *
 * Separate from `setPharmacyStatus` because it answers a separate question.
 * The pharmacy stays approved: it signs in, its dashboard works, its public
 * page still loads for anyone holding the link. What changes is that patients
 * cannot find it and cannot order from it — the page renders as a preview
 * with its buttons disabled, and the order and consultation APIs refuse.
 *
 * No email goes out. Unlike approval or going inactive, this is not a decision
 * about the pharmacy's standing, and the one pharmacy it exists for — the demo
 * page shown to prospects — has nobody to tell.
 */
export async function setPharmacyListed(pharmacyId: string, listed: boolean): Promise<R> {
  const { db } = await requireAdmin();
  const { error } = await db.from("pharmacies").update({ listed }).eq("id", pharmacyId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/pharmacies");
  revalidatePath(`/pharmacies/${pharmacyId}`);
  return { ok: true };
}

const newPharmacySchema = z.object({
  name: z.string().trim().min(2, "Enter the pharmacy's name").max(160),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(10, "Initial password must be at least 10 characters"),
});

export type NewPharmacyState = { error?: string; id?: string } | null;

/**
 * Admin creates a pharmacy's login, for a pharmacy that cannot create its own.
 *
 * The ordinary signup mails a confirmation link to the pharmacy's inbox, and
 * a pharmacy being onboarded over the phone — or one whose mailbox nobody
 * can reach — never gets past it. This creates the account already
 * confirmed, with a password the admin reads out, and stops there: the
 * pharmacy signs in and goes through the same onboarding wizard as everyone
 * else, from step one. Nothing here approves anything.
 */
export async function createPharmacy(_prev: NewPharmacyState, fd: FormData): Promise<NewPharmacyState> {
  const parsed = newPharmacySchema.safeParse(Object.fromEntries(fd.entries()));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form" };
  const { name, email, password } = parsed.data;
  const { db } = await requireAdmin();

  // Asked before creating, because Supabase answers a duplicate address with
  // a message about the password, and "Password should be at least..." is a
  // dead end for an admin who typed an address that already has an account.
  const { data: existing } = await db.from("pharmacies").select("id").eq("email", email).maybeSingle();
  if (existing) return { error: "A pharmacy already uses that email. Open it from the list instead." };

  const { data: created, error: authErr } = await db.auth.admin.createUser({
    email,
    password,
    // The point of the whole feature: no link to click, because nobody here
    // can open that inbox.
    email_confirm: true,
    user_metadata: { role: "pharmacy", full_name: name },
  });
  if (authErr || !created.user) {
    const taken = /already|exists|registered/i.test(authErr?.message ?? "");
    return { error: taken ? "That email already has an account." : (authErr?.message ?? "Could not create the login") };
  }
  // The auth trigger creates the profile; force the role in case metadata is ignored.
  await db.from("profiles").upsert({ id: created.user.id, role: "pharmacy", full_name: name });

  // The same draft row the ordinary signup makes, at step one, with the name
  // filled in so the wizard opens on something rather than a blank field.
  // `submitted_at` stays null: nothing has been submitted and nothing is
  // waiting on an admin yet.
  const { data: pharmacy, error } = await db
    .from("pharmacies")
    .upsert({ owner_user_id: created.user.id, email, name, status: "pending", signup_step: 1 }, { onConflict: "owner_user_id" })
    .select("id")
    .maybeSingle();
  if (error || !pharmacy) {
    await db.auth.admin.deleteUser(created.user.id);
    return { error: error?.message ?? "Could not create the pharmacy" };
  }

  revalidatePath("/pharmacies");
  return { id: pharmacy.id };
}
