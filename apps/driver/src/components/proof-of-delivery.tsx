"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import SignaturePad from "signature_pad";
import { Banknote, Camera, Eraser, Check, FileText, X } from "lucide-react";
import { formatCurrency } from "@getmed/core/format";
// The deep path on purpose: @getmed/core/orders re-exports the order service,
// which reaches Twilio and the filesystem. In a client component that is a
// bundler error, not a runtime one — the pure helpers live on their own.
import {
  COLLECTION_NOTE_MAX,
  collectionGaps,
  hasCollectionDuty,
  owesCash,
  type CollectionAnswer,
  type CollectionAnswers,
  type CollectionDuty,
} from "@getmed/core/orders/collection";
import {
  Button, Card, CardContent, FormError, HandlingBadges, Spinner, Textarea, toast, type Handling,
} from "@getmed/ui";
import { formatBytes, preparePhoto } from "@/lib/photo";
import { postWithProgress, UploadError } from "@/lib/upload";

const BLANK: CollectionAnswer = { collected: null, note: null };

/** Camera capture (PWA) + canvas signature pad → POST /api/orders/[id]/deliver. */
export function ProofOfDelivery({
  orderId,
  duty,
  handling,
}: {
  orderId: string;
  duty: CollectionDuty;
  /** What this parcel needs, repeated at the door. */
  handling: Handling;
}) {
  const router = useRouter();
  const asks = hasCollectionDuty(duty);
  // A controlled substance is handed to a person, and the photo that
  // proves it is of their ID rather than of a doorstep. Nothing here
  // enforces that — one photo is taken either way — so the screen has to
  // say which one it wants, at the moment the camera opens.
  const controlled = handling.hasNarcotics;
  const [answers, setAnswers] = useState<CollectionAnswers>({ cash: BLANK, prescription: BLANK });
  const [photo, setPhoto] = useState<File | null>(null);
  const [originalBytes, setOriginalBytes] = useState<number | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // How far the bytes have got, and whether they have stopped moving. A
  // driver on one bar needs to tell a slow upload from a dead one, and a
  // spinner cannot say which it is.
  const [sent, setSent] = useState(0);
  const [phase, setPhase] = useState<"uploading" | "finishing" | null>(null);
  const [stalled, setStalled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pad = useRef<SignaturePad | null>(null);
  const abort = useRef<AbortController | null>(null);
  const lastTick = useRef(0);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const resize = () => {
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      const data = pad.current?.toData();
      c.width = c.offsetWidth * ratio;
      c.height = c.offsetHeight * ratio;
      c.getContext("2d")?.scale(ratio, ratio);
      pad.current?.clear();
      if (data) pad.current?.fromData(data);
    };
    pad.current = new SignaturePad(c, { penColor: "#1f2524", minWidth: 1, maxWidth: 2.5 });
    pad.current.addEventListener("endStroke", () => setHasSignature(!pad.current?.isEmpty()));
    resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      pad.current?.off();
    };
  }, []);

  // The preview holds a blob URL alive; letting go of it when the driver
  // retakes the photo keeps a long shift from piling them up.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  // Nothing off the wire for twelve seconds, while bytes are supposed to be
  // leaving: say so, rather than spin in silence.
  useEffect(() => {
    if (phase !== "uploading") return;
    const timer = setInterval(() => {
      if (Date.now() - lastTick.current > 12_000) setStalled(true);
    }, 2_000);
    return () => clearInterval(timer);
  }, [phase]);

  const takePhoto = async (file: File | null) => {
    if (!file) return;
    setPhoto(null);
    setPreview(null);
    setOriginalBytes(null);
    setPreparing(true);
    try {
      const prepared = await preparePhoto(file, { detailed: controlled });
      setPhoto(prepared.file);
      setOriginalBytes(prepared.originalBytes);
      setPreview(URL.createObjectURL(prepared.file));
    } finally {
      setPreparing(false);
    }
  };

  const gaps = asks ? collectionGaps(duty, answers) : [];
  // The collection questions come first when there are any: the driver is
  // still at the door and can still fix a forgotten envelope, which is no
  // longer true once they have the signature and are walking away.
  const step = (n: number) => (asks ? n + 1 : n);

  const submit = async () => {
    if (!photo || !pad.current || pad.current.isEmpty()) return;
    if (gaps.length) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.set("photo", photo);
    fd.set("signature", pad.current.toDataURL("image/png"));
    fd.set("note", note.trim());
    for (const what of ["cash", "prescription"] as const) {
      const a = answers[what];
      if (a.collected == null) continue;
      fd.set(`collected_${what}`, a.collected ? "yes" : "no");
      if (a.note) fd.set(`collected_${what}_note`, a.note);
    }
    const controller = new AbortController();
    abort.current = controller;
    lastTick.current = Date.now();
    setSent(0);
    setStalled(false);
    setPhase("uploading");

    // Set on the way out, so the form is not handed back to the driver while
    // the router is already navigating off it.
    let delivered = false;
    try {
      const res = await postWithProgress(`/api/orders/${orderId}/deliver`, fd, {
        signal: controller.signal,
        onProgress: ({ loaded, total }) => {
          lastTick.current = Date.now();
          setStalled(false);
          setSent(total > 0 ? loaded / total : 0);
          // The bytes are at our door; what is left is the bucket and the
          // database, which report nothing, so the bar stops climbing here.
          if (loaded >= total) setPhase("finishing");
        },
      });
      if (res.ok) {
        delivered = true;
        toast.success("Delivered — nice work");
        router.push("/");
        router.refresh();
        return;
      }
      setError(res.body.error ?? "We couldn't upload the proof of delivery. Check your signal and try again.");
    } catch (err) {
      // Cancelling is an answer, not a fault: the photo, the signature and
      // the answers are all still on the screen to send again.
      if (err instanceof UploadError && err.kind === "aborted") return;
      setError(
        err instanceof UploadError && err.kind === "timeout"
          ? "The upload gave up after two minutes. Nothing here is lost — move somewhere with better signal and send it again."
          : "We couldn't upload the proof of delivery. Check your signal and try again.",
      );
    } finally {
      abort.current = null;
      if (!delivered) {
        setBusy(false);
        setPhase(null);
        setSent(0);
        setStalled(false);
      }
    }
  };

  return (
    <div className="relative mt-4 space-y-4">
      <FormError message={error} title="Delivery not completed" />
      <HandlingBadges handling={handling} />
      {asks ? (
        <Card className="border-warning-500/40 bg-warning-100">
          <CardContent>
            <p className="text-sm font-medium">1. Before you leave</p>
            <p className="mt-1 text-xs text-ink-600">
              You can still mark this delivered either way — just tell us what happened.
            </p>
            {owesCash(duty) ? (
              <Collected
                icon={<Banknote className="size-4" />}
                label={`Did you collect ${formatCurrency(duty.cash ?? 0)} from the patient?`}
                whyLabel="Why was the cash not collected?"
                whyPlaceholder="Patient had no cash. Said they would e-transfer the pharmacy."
                answer={answers.cash}
                onChange={(cash) => setAnswers((a) => ({ ...a, cash }))}
              />
            ) : null}
            {duty.prescription ? (
              <Collected
                icon={<FileText className="size-4" />}
                label="Did you collect the original prescription?"
                whyLabel="Why was the prescription not collected?"
                whyPlaceholder="Patient could not find it. Will drop it at the pharmacy."
                answer={answers.prescription}
                onChange={(prescription) => setAnswers((a) => ({ ...a, prescription }))}
              />
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardContent>
          <p className="text-sm font-medium">
            {step(1)}. {controlled ? "Photo of the patient's ID" : "Photo at the door"}
          </p>
          {controlled ? (
            <p className="mt-1 text-xs font-medium text-amber-900">
              Controlled substance. Hand it to the patient in person — never left at a door — and photograph the ID
              they show you.
            </p>
          ) : null}
          <label className="mt-2 flex aspect-[4/3] cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-ink-300 bg-ink-50">
            {preview ? <img src={preview} alt={controlled ? "Photo of the patient's ID" : "Delivery photo"} className="h-full w-full object-cover" /> : preparing ? <Spinner label="Preparing the photo…" /> : <span className="flex flex-col items-center gap-1 px-4 text-center text-sm text-ink-500"><Camera className="size-7 text-brand-600" /> {controlled ? "Tap to photograph their ID" : "Tap to take a photo"}</span>}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={busy || preparing}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                // Cleared so that retaking the same shot fires change again.
                e.target.value = "";
                void takePhoto(file);
              }}
            />
          </label>
          {/* Said out loud, because it is the reason the wait is short: a
              4 MB photo off the camera leaves the phone as a few hundred KB. */}
          {photo && !preparing ? (
            <p className="mt-2 text-xs text-ink-500">
              Ready to send · {formatBytes(photo.size)}
              {originalBytes != null && originalBytes > photo.size ? (
                <span className="text-ink-400"> (from {formatBytes(originalBytes)})</span>
              ) : null}
            </p>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <div className="flex items-center justify-between"><p className="text-sm font-medium">{step(2)}. Recipient signature</p><Button size="sm" variant="ghost" disabled={busy} onClick={() => { pad.current?.clear(); setHasSignature(false); }}><Eraser /> Clear</Button></div>
          <canvas ref={canvas} className="mt-2 h-44 w-full touch-none rounded-xl border border-ink-300 bg-white" aria-label="Signature pad" />
          <p className="mt-1 text-xs text-ink-500">Ask the recipient to sign with their finger.</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <label htmlFor="pod-note" className="text-sm font-medium">{step(3)}. Note <span className="font-normal text-ink-500">(optional)</span></label>
          <Textarea
            id="pod-note"
            rows={3}
            maxLength={500}
            disabled={busy}
            className="mt-2"
            placeholder="Left with the building concierge. Patient not home."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="mt-1 text-xs text-ink-500">
            Anything the pharmacy should know. Never write down medication or health details.
          </p>
        </CardContent>
      </Card>
      {gaps.length ? (
        <ul className="rounded-xl bg-warning-100 px-4 py-3 text-sm text-amber-900">
          {gaps.map((g) => <li key={g}>· {g}</li>)}
        </ul>
      ) : null}
      {/* Where the old full-screen overlay was. It covered the whole page,
          said nothing about progress and could not be dismissed, so a driver
          in a dead spot was locked out of their own screen. This sits in the
          flow instead: the page stays theirs, the bar shows bytes actually
          leaving, and Cancel always works. */}
      {phase ? (
        <Card>
          <CardContent>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">
                {phase === "finishing" ? "Saving the delivery…" : "Uploading photo and signature…"}
              </p>
              <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
                <X /> Cancel
              </Button>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-ink-100">
              <div
                className="h-full rounded-full bg-brand-600 transition-[width] duration-200"
                style={{ width: `${Math.round((phase === "finishing" ? 0.95 : 0.04 + 0.86 * sent) * 100)}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-ink-500">
              {phase === "finishing"
                ? "The photo is through. Nearly there."
                : stalled
                  ? "Your signal looks weak — this is still trying. You can keep waiting, or cancel and send it again from a better spot."
                  : `${Math.round(sent * 100)}% sent`}
            </p>
          </CardContent>
        </Card>
      ) : null}
      <Button size="lg" className="w-full" disabled={!photo || preparing || !hasSignature || gaps.length > 0} loading={busy} loadingText="Sending…" onClick={submit}>
        <Check /> Mark as delivered
      </Button>
    </div>
  );
}

/**
 * One yes/no about something the driver was meant to come away with, and the
 * reason when the answer is no.
 *
 * Deliberately not a checkbox: an unticked box reads the same whether the
 * driver answered no or never looked, and the two mean very different things
 * to whoever reads the record afterwards.
 */
function Collected({
  icon,
  label,
  whyLabel,
  whyPlaceholder,
  answer,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  whyLabel: string;
  whyPlaceholder: string;
  answer: CollectionAnswer;
  onChange: (answer: CollectionAnswer) => void;
}) {
  const id = useId();
  return (
    <div className="mt-3 rounded-xl border border-warning-500/30 bg-white p-3">
      <p className="flex items-start gap-2 text-sm font-medium">
        <span className="mt-0.5 text-amber-700">{icon}</span>
        {label}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {[
          { value: true, text: "Yes, collected" },
          { value: false, text: "No" },
        ].map((o) => (
          <Button
            key={o.text}
            type="button"
            size="sm"
            variant={answer.collected === o.value ? "primary" : "outline"}
            aria-pressed={answer.collected === o.value}
            onClick={() => onChange({ collected: o.value, note: o.value ? null : answer.note })}
          >
            {o.text}
          </Button>
        ))}
      </div>
      {answer.collected === false ? (
        <div className="mt-3">
          <label htmlFor={id} className="text-xs font-medium text-ink-700">{whyLabel}</label>
          <Textarea
            id={id}
            rows={2}
            maxLength={COLLECTION_NOTE_MAX}
            className="mt-1"
            placeholder={whyPlaceholder}
            value={answer.note ?? ""}
            onChange={(e) => onChange({ collected: false, note: e.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}
