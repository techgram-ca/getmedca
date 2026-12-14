"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireManager } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { assignDriver, reassignDelivery, unassignDriver } from "@getmed/core/orders";

/** What happened to one delivery, so a bulk assign can report per stop. */
export type AssignOutcome = { orderId: string; ok: boolean; error?: string };
export type AssignResult = { ok: true; outcomes: AssignOutcome[] } | { ok: false; error: string };

const schema = z.object({
  orderIds: z.array(z.string().uuid()).min(1, "Nothing selected").max(50, "Too many at once"),
  driverId: z.string().uuid(),
});

/**
 * Gives one or many deliveries to a driver.
 *
 * Each is assigned on its own and a failure is reported rather than thrown:
 * handing a pharmacy's run to a driver should not be all-or-nothing because
 * one delivery in it has no zone set. The dispatcher is told which stayed
 * behind and why, and the rest are already on their way.
 *
 * The manager is recorded as the actor, not borrowed as an admin, so the
 * order history says who really did it.
 */
export async function assignDeliveries(orderIds: string[], driverId: string): Promise<AssignResult> {
  const parsed = schema.safeParse({ orderIds, driverId });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the selection" };
  const { session, db } = await requireManager();

  const outcomes: AssignOutcome[] = [];
  for (const orderId of [...new Set(parsed.data.orderIds)]) {
    try {
      await assignDriver(orderId, parsed.data.driverId, session.userId, { db }, "manager");
      outcomes.push({ orderId, ok: true });
    } catch (e) {
      outcomes.push({
        orderId,
        ok: false,
        error: e instanceof AppError ? e.message : "Could not assign this delivery",
      });
    }
  }
  revalidatePath("/");
  revalidatePath("/map");
  return { ok: true, outcomes };
}

const oneSchema = z.object({ orderId: z.string().uuid(), driverId: z.string().uuid() });

/**
 * Moves one delivery to a different driver.
 *
 * Not folded into assignDeliveries: that one hands out work nobody has yet,
 * and reporting "1 of 1 assigned" for a parcel being taken off a driver
 * mid-round reads as the wrong event. This one answers yes or no.
 */
export async function moveDelivery(orderId: string, driverId: string): Promise<{ ok: boolean; error?: string }> {
  const parsed = oneSchema.safeParse({ orderId, driverId });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the selection" };
  try {
    const { session, db } = await requireManager();
    await reassignDelivery(parsed.data.orderId, parsed.data.driverId, session.userId, { db }, "manager");
    revalidatePath("/");
    revalidatePath("/map");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Could not move this delivery" };
  }
}

/** Takes one or many deliveries back off their drivers, into the ready queue. */
export async function unassignDeliveries(orderIds: string[]): Promise<AssignResult> {
  const parsed = z.array(z.string().uuid()).min(1, "Nothing selected").max(50, "Too many at once").safeParse(orderIds);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the selection" };
  const { session, db } = await requireManager();

  const outcomes: AssignOutcome[] = [];
  for (const orderId of [...new Set(parsed.data)]) {
    try {
      await unassignDriver(orderId, session.userId, { db }, "manager");
      outcomes.push({ orderId, ok: true });
    } catch (e) {
      outcomes.push({
        orderId,
        ok: false,
        error: e instanceof AppError ? e.message : "Could not take this delivery back",
      });
    }
  }
  revalidatePath("/");
  revalidatePath("/map");
  return { ok: true, outcomes };
}
