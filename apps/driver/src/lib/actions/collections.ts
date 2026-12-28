"use server";

import { revalidatePath } from "next/cache";
import { requireDriver } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { handBack } from "@getmed/core/collections";

type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export async function handBackAction(pharmacyId: string, collectionIds: string[]): Promise<Result<{ moved: number }>> {
  try {
    const { driver } = await requireDriver();
    const { moved } = await handBack(driver.id, pharmacyId, collectionIds);
    revalidatePath("/collections");
    return { ok: true, data: { moved } };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
}
