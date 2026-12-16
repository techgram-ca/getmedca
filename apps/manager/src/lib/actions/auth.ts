"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@getmed/db/server";
import { supabaseConfigError } from "@getmed/db/env";

export type AuthState = { error?: string; message?: string } | null;

export async function login(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = z
    .object({ email: z.string().trim().email(), password: z.string().min(8), next: z.string().optional() })
    .safeParse(Object.fromEntries(fd.entries()));
  if (!parsed.success) return { error: "Enter a valid email and password" };
  // A deployment with no Supabase credentials throws on the next line,
  // which reaches the visitor as a blank server error. Say what is wrong.
  const misconfigured = supabaseConfigError();
  if (misconfigured) return { error: misconfigured };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error || !data.user) return { error: "Incorrect email or password" };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profile?.role !== "manager") {
    await supabase.auth.signOut();
    return { error: "This account is not a manager account" };
  }
  // A single leading slash only: "//evil.example" is a protocol-relative URL
  // that a browser follows off this site entirely.
  const next = parsed.data.next;
  redirect(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

/**
 * The one thing a manager may change about their own account.
 *
 * Needed because an admin reset hands over a generated password — readable
 * down a phone line, but not one anybody wants to keep typing. Without this
 * there is no way off it.
 */
export async function changePassword(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = z
    .object({ password: z.string().min(10, "Use at least 10 characters"), confirm: z.string() })
    .safeParse(Object.fromEntries(fd.entries()));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid password" };
  if (parsed.data.password !== parsed.data.confirm) return { error: "Passwords do not match" };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  return error ? { error: error.message } : { message: "Password updated" };
}
