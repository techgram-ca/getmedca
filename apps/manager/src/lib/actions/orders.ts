"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireManager } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { createStaffOrder } from "@getmed/core/orders";
import { phoneSchema } from "@getmed/core/validation";

export type NewOrderResult = { ok: true; orderId: string } | { ok: false; error: string };

const schema = z.object({
  pharmacyId: z.string().uuid("Choose the pharmacy"),
  orderType: z.enum(["new", "transfer"]),
  patientName: z.string().trim().min(2, "Enter the patient's name").max(120),
  patientPhone: phoneSchema,
  address: z.object({
    line: z.string().trim().min(4, "Enter the delivery address"),
    city: z.string().trim().max(80).nullable().optional(),
    postalCode: z.string().trim().max(12).nullable().optional(),
    lat: z.number().nullable().optional(),
    lng: z.number().nullable().optional(),
  }),
  deliveryNotes: z.string().trim().max(500).optional(),
  // Typed, because the engine prices the counter to a patient and this trip
  // is neither. Zero is allowed: a redelivery GetMed decides to absorb.
  deliveryFee: z.number().min(0, "Enter the delivery price").max(1000, "That price looks wrong"),
  requiresRefrigeration: z.boolean(),
  hasNarcotics: z.boolean(),
  cashToCollect: z.number().min(0).max(10000).nullable(),
  reason: z.string().trim().min(4, "Say why GetMed is raising this order").max(500),
});

/**
 * Raises an order on a pharmacy's behalf.
 *
 * Everything the pharmacy's own form asks, plus a price and a reason. The
 * pharmacy is billed for a trip it never quoted on, so the reason is not
 * optional: months later it is the only answer to a disputed charge.
 */
export async function createOrderForPharmacy(input: unknown): Promise<NewOrderResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  try {
    const { session, db } = await requireManager();
    const d = parsed.data;
    const order = await createStaffOrder(
      session.userId,
      {
        pharmacyId: d.pharmacyId,
        orderType: d.orderType,
        patientName: d.patientName,
        patientPhone: d.patientPhone,
        deliveryAddress: d.address,
        deliveryNotes: d.deliveryNotes || null,
        deliveryFee: d.deliveryFee,
        requiresRefrigeration: d.requiresRefrigeration,
        hasNarcotics: d.hasNarcotics,
        cashToCollect: d.cashToCollect,
        reason: d.reason,
      },
      { db },
    );
    revalidatePath("/");
    revalidatePath("/map");
    return { ok: true, orderId: order.id };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Could not create the order" };
  }
}
