import { NextResponse } from "next/server";
import { requireDriver } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { deliverOrder } from "@getmed/core/orders";
import { uploadDataUrl, uploadPrivate } from "@getmed/core/storage";
import { handler } from "@/lib/api";

/**
 * One collection answer off the form. Absent means the driver was never asked
 * — deliverOrder decides what the order actually owed, so a wrong answer here
 * cannot invent an obligation.
 */
function answer(fd: FormData, what: "cash" | "prescription") {
  const raw = fd.get(`collected_${what}`);
  const collected = raw === "yes" ? true : raw === "no" ? false : null;
  const note = fd.get(`collected_${what}_note`);
  return { collected, note: typeof note === "string" ? note : null };
}

/** Proof of delivery: photo + signature + optional note → private bucket → status delivered. */
export const POST = handler(async (req: Request, ctx: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await ctx.params;
  const { driver, db } = await requireDriver();
  const fd = await req.formData();
  const photo = fd.get("photo");
  const signature = fd.get("signature");
  const note = typeof fd.get("note") === "string" ? String(fd.get("note")).slice(0, 500) : null;
  if (!(photo instanceof File) || photo.size === 0) throw new AppError("A delivery photo is required");
  if (typeof signature !== "string" || !signature.startsWith("data:image/")) throw new AppError("A signature is required");

  const [photoPath, signaturePath] = await Promise.all([
    uploadPrivate(db, "proof-of-delivery", `${orderId}/photo`, photo, true),
    uploadDataUrl(db, "proof-of-delivery", `${orderId}/signature`, signature),
  ]);
  const order = await deliverOrder(
    orderId,
    driver.id,
    {
      photoPath,
      signaturePath,
      note,
      collection: { cash: answer(fd, "cash"), prescription: answer(fd, "prescription") },
    },
    { db },
  );
  return NextResponse.json({ ok: true, status: order.status });
});
