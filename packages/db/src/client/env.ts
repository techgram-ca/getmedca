/**
 * Supabase credentials. Prefers the current key format (sb_publishable_… /
 * sb_secret_…) and falls back to the legacy anon / service_role JWT keys.
 */
export function supabaseUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL;
}

/** Browser-safe key: publishable (preferred) or legacy anon. */
export function supabasePublishableKey(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

/** Server-only key that bypasses RLS: secret (preferred) or legacy service_role. */
export function supabaseSecretKey(): string | undefined {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
}

/**
 * What this deployment is missing before anyone can sign in, if anything.
 *
 * Returned rather than thrown. Creating a client throws, which turns a
 * sign-in into a blank "a server error occurred" — and the only person who
 * ever sees a sign-in screen for a staff app is the operator who can go and
 * set the variable. Telling them which one saves a log dig they may not have
 * access to. Names of variables, never values.
 */
export function supabaseConfigError(): string | null {
  const missing: string[] = [];
  if (!supabaseUrl()) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!supabasePublishableKey()) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  if (!missing.length) return null;
  const plural = missing.length > 1;
  return (
    `Sign-in is not configured on this deployment: ${missing.join(" and ")} ` +
    `${plural ? "are" : "is"} not set. Add ${plural ? "them" : "it"} to this project's ` +
    `environment variables in Vercel and redeploy.`
  );
}
