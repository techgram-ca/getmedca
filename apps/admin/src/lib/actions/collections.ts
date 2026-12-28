"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { resolveDispute } from "@getmed/core/collections";

export type ActionResult = { ok: true } | { ok: false; error: string };

/** Only an admin closes one of these. Dispatch can see them, not end them. */
export async function resolveDisputeAction(collectionId: string, resolution: string): Promise<ActionResult> {
  try {
    const { session } = await requireAdmin();
    await resolveDispute(collectionId, session.userId, resolution);
    revalidatePath("/collections");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
}
