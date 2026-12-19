"use server";

import { revalidatePath } from "next/cache";
import { requireDriver } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { acceptHandover, cancelHandover, rejectHandover, requestHandover } from "@getmed/core/orders";

type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: (driverId: string) => Promise<T>): Promise<Result<T>> {
  try {
    const { driver } = await requireDriver();
    const data = await fn(driver.id);
    revalidatePath("/");
    revalidatePath("/map");
    revalidatePath("/route");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
}

/** Offer parcels in this driver's car to another driver. Nothing moves until they accept. */
export async function requestHandoverAction(toDriverId: string, orderIds: string[]) {
  return run((d) => requestHandover(d, toDriverId, orderIds));
}

/** Take the lot. Partial acceptance does not exist: half a handover is a lost parcel. */
export async function acceptHandoverAction(handoverId: string) {
  return run((d) => acceptHandover(handoverId, { role: "driver", id: d }));
}

export async function rejectHandoverAction(handoverId: string, reason: string) {
  return run((d) => rejectHandover(handoverId, d, reason));
}

/** The driver who raised it changes their mind, before it is answered. */
export async function cancelHandoverAction(handoverId: string) {
  return run((d) => cancelHandover(handoverId, { role: "driver", id: d }));
}

/** Every other active driver, for the picker. */
export async function otherDrivers() {
  const { driver, db } = await requireDriver();
  const { data } = await db
    .from("drivers")
    .select("id, name, phone, vehicle_make, vehicle_model")
    .eq("active", true)
    .neq("id", driver.id)
    .order("name");
  return data ?? [];
}
