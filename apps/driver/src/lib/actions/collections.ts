"use server";

import { revalidatePath } from "next/cache";
import { requireDriver } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import {
  acceptCollectionHandover,
  cancelCollectionHandover,
  handBack,
  rejectCollectionHandover,
  requestCollectionHandover,
} from "@getmed/core/collections";

type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: (driverId: string) => Promise<T>): Promise<Result<T>> {
  try {
    const { driver } = await requireDriver();
    const data = await fn(driver.id);
    revalidatePath("/collections");
    revalidatePath("/");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
}

export async function handBackAction(pharmacyId: string, collectionIds: string[]): Promise<Result<{ moved: number }>> {
  return run(async (driverId) => handBack(driverId, pharmacyId, collectionIds));
}

export async function offerCollectionsAction(toDriverId: string, collectionIds: string[]): Promise<Result<unknown>> {
  return run((driverId) => requestCollectionHandover(driverId, toDriverId, collectionIds));
}

export async function acceptCollectionHandoverAction(handoverId: string): Promise<Result<{ moved: number }>> {
  return run((driverId) => acceptCollectionHandover(handoverId, driverId));
}

export async function rejectCollectionHandoverAction(handoverId: string, reason: string): Promise<Result<unknown>> {
  return run((driverId) => rejectCollectionHandover(handoverId, driverId, reason));
}

export async function cancelCollectionHandoverAction(handoverId: string): Promise<Result<unknown>> {
  return run((driverId) => cancelCollectionHandover(handoverId, driverId));
}
