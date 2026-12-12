import { Logo } from "./logo";
import { Button } from "./button";

/**
 * Signed in, and still not allowed in.
 *
 * This is a screen rather than a redirect because the redirect does not
 * work: every staff app's proxy decides access from the role on the profile,
 * so sending somebody back to the login page lands them right back here, and
 * round again. The session has to end for the loop to end, and only the
 * person holding it can do that — so they are told what is wrong and given
 * the one button that fixes it.
 */
export function NoAccess({
  title = "You cannot use this app",
  message,
  signOut,
}: {
  title?: string;
  message: string;
  signOut: () => Promise<void>;
}) {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-brand-600 px-5 py-10">
      <div className="mx-auto w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Logo light />
        </div>
        <div className="surface p-6 text-center">
          <h1 className="text-lg font-semibold text-ink-900">{title}</h1>
          <p className="mt-2 text-sm text-ink-600">{message}</p>
          <p className="mt-3 text-xs text-ink-400">
            If this is wrong, ask GetMed support to check your account, then sign in again.
          </p>
          <form action={signOut} className="mt-5">
            <Button type="submit" size="lg" className="w-full">
              Sign out
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
