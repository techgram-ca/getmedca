"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { generateInitialPassword, requireAdmin } from "@getmed/core/auth";
import { phoneSchema } from "@getmed/core/validation";

export type ManagerState = { error?: string; id?: string } | null;

const schema = z.object({
  name: z.string().trim().min(2, "Enter their full name").max(120),
  phone: phoneSchema,
  email: z.string().trim().email("That is not an email address"),
  password: z.string().min(10, "Initial password must be at least 10 characters"),
});

/**
 * Creates a manager's login and roster row.
 *
 * The role is written to the profile here rather than relied on from the
 * signup metadata: the trigger deliberately refuses to grant `manager` to
 * anyone who asks for it, so that nobody can self-assign dispatch access.
 * An admin granting it is the only path, and this is it.
 */
export async function createManager(_prev: ManagerState, fd: FormData): Promise<ManagerState> {
  const parsed = schema.safeParse(Object.fromEntries(fd.entries()));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form" };
  const m = parsed.data;
  const { db } = await requireAdmin();

  const { data: created, error: authErr } = await db.auth.admin.createUser({
    email: m.email,
    password: m.password,
    email_confirm: true,
    user_metadata: { role: "manager", full_name: m.name },
  });
  if (authErr || !created.user) return { error: authErr?.message ?? "Could not create login" };
  await db.from("profiles").upsert({ id: created.user.id, role: "manager", full_name: m.name });

  const { data, error } = await db
    .from("managers")
    .insert({ user_id: created.user.id, name: m.name, phone: m.phone, email: m.email })
    .select("id")
    .single();
  if (error || !data) {
    // Without the roster row the login is a profile that can sign in and do
    // nothing, which is worse than no account: it looks like a working one.
    await db.auth.admin.deleteUser(created.user.id);
    return { error: error?.message ?? "Could not create the manager" };
  }
  revalidatePath("/managers");
  return { id: data.id };
}

/**
 * Takes a manager off dispatch, or puts them back.
 *
 * Not a delete: `requireManager` refuses an inactive row at the next
 * request, and the orders they assigned keep pointing at someone real.
 */
export async function setManagerActive(managerId: string, active: boolean) {
  const { db } = await requireAdmin();
  const { error } = await db.from("managers").update({ active }).eq("id", managerId);
  if (error) return { ok: false as const, error: error.message };
  revalidatePath("/managers");
  revalidatePath(`/managers/${managerId}`);
  return { ok: true as const };
}

export type ResetResult = { ok: true; password: string } | { ok: false; error: string };

/**
 * Sets a new password and gives it back once, for an admin to hand over.
 *
 * Not a reset email. These logins are created by an admin typing a password
 * and passing it on, and several of them are at addresses that were never
 * real mailboxes — a link sent to one of those is a recovery path that
 * silently does not exist. The motion that created the account is the one
 * that recovers it.
 *
 * The password is returned to the caller and nowhere else: not logged, not
 * stored, not emailed. Whoever asked for it is the only one who sees it, and
 * only on the screen they asked from.
 */
export async function resetManagerPassword(managerId: string): Promise<ResetResult> {
  const { db } = await requireAdmin();
  const { data: manager } = await db.from("managers").select("user_id, name").eq("id", managerId).maybeSingle();
  if (!manager) return { ok: false, error: "That manager no longer exists" };
  if (!manager.user_id) return { ok: false, error: `${manager.name} has no login to reset` };

  const password = generateInitialPassword();
  const { error } = await db.auth.admin.updateUserById(manager.user_id, { password });
  if (error) return { ok: false, error: error.message };
  return { ok: true, password };
}
