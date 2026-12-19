"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { acceptHandover, cancelHandover } from "@getmed/core/orders";

type R = { ok: true } | { ok: false; error: string };

/**
 * Dispatch reaching into a handover the two drivers have not settled.
 *
 * A request sits pending until somebody answers it, by design — there is no
 * clock that can know whether two drivers have met. So the dispatcher who
 * is on the phone to both of them gets the two endings: push it through
 * when the bags have changed hands and nobody tapped anything, or call it
 * off when they have not and will not.
 *
 * Recorded as the manager, not borrowed from either driver: the order
 * history has to say who really did it.
 */
async function run(fn: (ctx: { userId: string; name: string | null; db: Awaited<ReturnType<typeof requireManager>>["db"] }) => Promise<unknown>): Promise<R> {
  try {
    const { session, manager, db } = await requireManager();
    await fn({ userId: session.userId, name: manager.name ?? null, db });
    revalidatePath("/");
    revalidatePath("/map");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
}

export async function forceAcceptHandover(handoverId: string) {
  return run(({ userId, name, db }) =>
    acceptHandover(handoverId, { role: "manager", id: userId, name }, { db }),
  );
}

export async function cancelHandoverAsManager(handoverId: string) {
  return run(({ userId, name, db }) =>
    cancelHandover(handoverId, { role: "manager", id: userId, name }, { db }),
  );
}
