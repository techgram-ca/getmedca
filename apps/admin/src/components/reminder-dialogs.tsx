"use client";

import { useEffect, useState, useTransition } from "react";
import { Mail, Paperclip } from "lucide-react";
import {
  Alert, Button, Checkbox, Dialog, DialogContent, Field, Input, Textarea, toast,
} from "@getmed/ui";
import type { Placeholder } from "@getmed/core/invoices";
import {
  draftReminder, loadReminderTemplate, saveReminderTemplate, sendOneReminder,
} from "@/lib/actions/invoices";

/**
 * The default chaser, as an admin edits it.
 *
 * Saving here changes what every later reminder starts from. Editing one
 * send does not come through this — that is the point of having both.
 */
export function TemplateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [pending, start] = useTransition();
  // One object rather than a field each plus a loading flag: null is "not
  // fetched yet", which keeps the effect free of the synchronous setState
  // that turns into a second render before the first has painted.
  const [draft, setDraft] = useState<{ subject: string; body: string; placeholders: Placeholder[] } | null>(null);
  // A failed load used to leave the dialog on "Loading…" for good, with no
  // way out but the Escape key. Saying so, with a way to close, is the
  // difference between a slow network and a broken screen.
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    loadReminderTemplate()
      .then((t) => {
        if (live) setDraft({ subject: t.subject, body: t.body, placeholders: t.placeholders });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [open]);

  // Dropped on close so reopening reads what was saved rather than what was
  // typed and abandoned.
  const close = () => {
    setDraft(null);
    setFailed(false);
    onClose();
  };

  const save = () =>
    start(async () => {
      if (!draft) return;
      const r = await saveReminderTemplate({ subject: draft.subject, body: draft.body });
      if (!r.ok) {
        toast.error(r.error ?? "Could not save");
        return;
      }
      toast.success("Template saved");
      close();
    });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        title="Reminder template"
        description="What every invoice chaser starts from. Editing a single send does not change this."
        className="max-w-2xl"
      >
        {failed ? (
          <div className="space-y-3">
            <Alert tone="warning">The template could not be loaded. Close this and try again.</Alert>
            <Button variant="outline" className="w-full" onClick={close}>Close</Button>
          </div>
        ) : !draft ? (
          <p className="py-6 text-center text-sm text-ink-500">Loading…</p>
        ) : (
          <div className="space-y-3">
            <Field label="Subject" htmlFor="tpl-subject">
              <Input
                id="tpl-subject"
                value={draft.subject}
                onChange={(e) => setDraft((d) => d && { ...d, subject: e.target.value })}
              />
            </Field>
            <Field label="Email" htmlFor="tpl-body">
              <Textarea
                id="tpl-body"
                rows={14}
                value={draft.body}
                onChange={(e) => setDraft((d) => d && { ...d, body: e.target.value })}
                className="font-mono text-xs"
              />
            </Field>
            {/* Clickable rather than documented: a placeholder typed by hand
                is a placeholder misspelt, and a misspelt one reaches the
                pharmacy as [amout-due]. */}
            <div>
              <p className="text-xs font-medium text-ink-600">
                Insert a placeholder — it is replaced per pharmacy when the email is sent.
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {draft.placeholders.map((ph) => (
                  <button
                    key={ph.key}
                    type="button"
                    title={`Example: ${ph.example}`}
                    onClick={() => setDraft((d) => d && { ...d, body: `${d.body}${ph.key}` })}
                    className="rounded-full border border-ink-200 bg-white px-2.5 py-1 font-mono text-[11px] text-ink-700 hover:border-brand-600 hover:text-brand-700"
                  >
                    {ph.key}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <Button variant="outline" className="flex-1" onClick={close} disabled={pending}>Cancel</Button>
              <Button
                className="flex-1"
                onClick={save}
                loading={pending}
                loadingText="Saving…"
                disabled={!draft.subject.trim() || !draft.body.trim()}
              >
                Save template
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * One pharmacy's chaser, opened for a last read before it goes.
 *
 * Pre-filled from the saved template with this pharmacy's figures already
 * in it, and editable without saving: the single awkward account is the
 * whole reason anyone wants to reword a chaser, and making that edit
 * permanent would be the wrong default.
 */
export function ComposeDialog({
  period,
  pharmacyId,
  onClose,
  onSent,
}: {
  period: string;
  pharmacyId: string | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState<
    | { ok: true; to: string; name: string; subject: string; body: string; missing: string[] }
    | { ok: false; error: string }
    | null
  >(null);
  const [attach, setAttach] = useState(true);

  useEffect(() => {
    if (!pharmacyId) return;
    let live = true;
    draftReminder(period, pharmacyId)
      .then((d) => {
        if (!live) return;
        setAttach(true);
        setDraft(
          d.ok
            ? { ok: true, to: d.to, name: d.pharmacyName, subject: d.subject, body: d.body, missing: d.missing }
            : { ok: false, error: d.error },
        );
      })
      .catch(() => {
        if (live) setDraft({ ok: false, error: "Could not prepare the email" });
      });
    return () => {
      live = false;
    };
  }, [period, pharmacyId]);

  const close = () => {
    setDraft(null);
    onClose();
  };

  const send = () =>
    start(async () => {
      if (!pharmacyId || !draft?.ok) return;
      const r = await sendOneReminder({
        period,
        pharmacyId,
        subject: draft.subject,
        body: draft.body,
        attachPdf: attach,
      });
      if (!r.ok) {
        toast.error(r.error ?? "Could not send");
        return;
      }
      if (r.sent > 0) toast.success(`Reminder sent to ${draft.name}`);
      for (const f of r.failures) toast.error(`${f.pharmacyName}: ${f.reason}`);
      if (r.sent === 0 && r.failures.length === 0) toast.error("Nothing was sent");
      setDraft(null);
      onSent();
    });

  return (
    <Dialog open={pharmacyId !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent
        title={draft?.ok ? `Remind ${draft.name}` : "Remind"}
        description={draft?.ok ? `Goes to ${draft.to}. Edits here apply to this email only.` : undefined}
        className="max-w-2xl"
      >
        {!draft ? (
          <p className="py-6 text-center text-sm text-ink-500">Preparing…</p>
        ) : !draft.ok ? (
          <div className="space-y-3">
            <Alert tone="warning">{draft.error}</Alert>
            <Button variant="outline" className="w-full" onClick={close}>Close</Button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* A placeholder the template got wrong would otherwise reach a
                pharmacy verbatim, in an email about money. */}
            {draft.missing.length > 0 ? (
              <Alert tone="warning" title="The template has a placeholder this could not fill">
                {draft.missing.join(", ")} — it will be sent exactly as written unless you change it.
              </Alert>
            ) : null}
            <Field label="Subject" htmlFor="one-subject">
              <Input
                id="one-subject"
                value={draft.subject}
                onChange={(e) => setDraft((d) => (d?.ok ? { ...d, subject: e.target.value } : d))}
              />
            </Field>
            <Field label="Email" htmlFor="one-body">
              <Textarea
                id="one-body"
                rows={14}
                value={draft.body}
                onChange={(e) => setDraft((d) => (d?.ok ? { ...d, body: e.target.value } : d))}
                className="font-mono text-xs"
              />
            </Field>
            <label className="flex items-center gap-2.5 text-sm text-ink-800">
              <Checkbox checked={attach} onCheckedChange={(on) => setAttach(on === true)} />
              <span className="flex items-center gap-1.5">
                <Paperclip className="size-3.5 text-ink-500" /> Attach the invoice PDF
              </span>
            </label>
            <div className="flex gap-2 pt-1">
              <Button variant="outline" className="flex-1" onClick={close} disabled={pending}>Cancel</Button>
              <Button
                className="flex-1"
                onClick={send}
                loading={pending}
                loadingText="Sending…"
                disabled={!draft.subject.trim() || !draft.body.trim()}
              >
                <Mail /> Send
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
