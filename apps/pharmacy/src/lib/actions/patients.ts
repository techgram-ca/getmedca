"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { phoneSchema } from "@getmed/core/validation";
import { requirePharmacy } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { deletePatient, listPatients, savePatient, type PatientOption } from "@getmed/core/patients";

type R<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof AppError ? e.message : "Something went wrong",
});

const patientSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Enter the patient's name").max(150),
  // The same rule an order uses, so a patient saved here and a patient
  // saved by placing an order are stored identically. Different rules were
  // how one person became two records: "416 555 1234" here, "+14165551234"
  // there.
  phone: phoneSchema,
  dob: z.string().trim().max(10).optional().or(z.literal("")),
  addressLine: z.string().trim().max(300).optional().or(z.literal("")),
  city: z.string().trim().max(120).optional().or(z.literal("")),
  postalCode: z.string().trim().max(10).optional().or(z.literal("")),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  smsConsent: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

export async function savePatientAction(input: unknown): Promise<R<{ patient: PatientOption }>> {
  const parsed = patientSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details" };
  try {
    const { pharmacy, db } = await requirePharmacy();
    const { id, ...rest } = parsed.data;
    const patient = await savePatient(db, pharmacy.id, rest, id);
    revalidatePath("/patients");
    return { ok: true, patient };
  } catch (e) {
    return fail(e);
  }
}

export async function deletePatientAction(id: string): Promise<R> {
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Nothing to remove" };
  try {
    const { pharmacy, db } = await requirePharmacy();
    await deletePatient(db, pharmacy.id, id);
    revalidatePath("/patients");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/**
 * The dropdown's search, run on the server.
 *
 * On the server because a pharmacy's list can run to thousands and shipping
 * all of them to a browser to filter in JavaScript is a slow page for the
 * sake of a fast keystroke.
 */
export async function searchPatientsAction(search: string): Promise<R<{ patients: PatientOption[] }>> {
  try {
    const { pharmacy, db } = await requirePharmacy();
    const patients = await listPatients(db, pharmacy.id, { search, limit: 20 });
    return { ok: true, patients };
  } catch (e) {
    return fail(e);
  }
}
