"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound, TriangleAlert } from "lucide-react";
import { Alert, Button, Dialog, DialogContent, toast } from "@getmed/ui";

type ResetResult = { ok: true; password: string } | { ok: false; error: string };

/**
 * Sets a new password and shows it once.
 *
 * Shown once because it is never stored anywhere it could be shown again —
 * the only copy is on this screen, and the dialog says so before the admin
 * closes it rather than after. The confirm step exists for the same reason
 * the reset does: a mis-click here signs somebody out of their shift.
 */
export function PasswordResetButton({
  name,
  reset,
  size = "sm",
  variant = "outline",
}: {
  name: string;
  reset: () => Promise<ResetResult>;
  size?: "sm" | "md";
  variant?: "outline" | "ghost";
}) {
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const run = () =>
    start(async () => {
      const r = await reset();
      if (!r.ok) {
        toast.error(r.error);
        setConfirming(false);
        return;
      }
      setConfirming(false);
      setCopied(false);
      setPassword(r.password);
    });

  const copy = async () => {
    if (!password) return;
    await navigator.clipboard.writeText(password);
    setCopied(true);
    toast.success("Copied");
  };

  return (
    <>
      <Button size={size} variant={variant} onClick={() => setConfirming(true)}>
        <KeyRound /> Reset password
      </Button>

      <Dialog open={confirming} onOpenChange={(o) => !o && setConfirming(false)}>
        <DialogContent title={`Reset ${name}'s password?`} className="max-w-md">
          <p className="text-sm text-ink-600">
            Their current password stops working immediately, and they are signed out everywhere. You will be shown a
            new one to pass on.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button loading={pending} loadingText="Resetting…" onClick={run}>Reset it</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={password !== null} onOpenChange={(o) => !o && setPassword(null)}>
        <DialogContent title={`New password for ${name}`} className="max-w-md">
          <Alert tone="warning">
            <span className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>This is the only time it is shown. Nothing stores it — if you lose it, reset again.</span>
            </span>
          </Alert>
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-ink-200 bg-ink-50 p-3">
            <code className="flex-1 select-all font-mono text-lg tracking-wide text-ink-950">{password}</code>
            <Button size="sm" variant="outline" onClick={copy}>{copied ? <Check /> : <Copy />}</Button>
          </div>
          <p className="mt-2 text-xs text-ink-500">
            Read it out or send it the way you would any credential — not by email to the address on the account, which
            may not be a real mailbox.
          </p>
          <div className="mt-4 flex justify-end">
            <Button onClick={() => setPassword(null)}>Done</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
