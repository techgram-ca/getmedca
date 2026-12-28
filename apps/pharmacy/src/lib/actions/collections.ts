"use server";

import { revalidatePath } from "next/cache";
import { requirePharmacy } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { disputeCollection, markReceived } from "@getmed/core/collections";

export type ActionResult = { ok: true } | { ok: false; error: string };

async function run(fn: (pharmacyId: string) => Promise<unknown>): Promise<ActionResult> {
  try {
    const { pharmacy } = await requirePharmacy();
    await fn(pharmacy.id);
    revalidatePath("/collections");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
}

/** Works whether or not the driver has submitted anything: see the service. */
export async function markReceivedAction(collectionIds: string[]): Promise<ActionResult> {
  return run(async (pharmacyId) => {
    const moved = await markReceived(pharmacyId, collectionIds, pharmacyId);
    if (moved === 0) throw new AppError("Those were already settled", 409);
  });
}

export async function disputeAction(collectionId: string, note: string): Promise<ActionResult> {
  return run((pharmacyId) => disputeCollection(pharmacyId, collectionId, note));
}
