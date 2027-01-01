import { z } from "zod";
import { businessDay, shiftDay } from "../format";
import { CASH_MAX } from "./cash";
import { addressSchema, optionalNumberField, phoneSchema } from "./common";

/** How far ahead a pharmacy may book. Beyond this it is not a delivery yet. */
const MAX_DAYS_AHEAD = 60;

/** One row of the pharmacy's "Add order" form. Several rows may be submitted at once. */
export const manualOrderRowSchema = z.object({
  orderType: z.enum(["new", "transfer", "otc"]),
  /**
   * The saved patient this is for, when one was chosen from the dropdown.
   * Null when the details were typed, which is what tells the server to save
   * them as a new patient afterwards.
   */
  patientId: z.string().uuid().nullable().optional(),
  patientName: z.string().trim().min(2, "Enter the patient's name").max(120),
  patientPhone: phoneSchema,
  patientDob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date").optional().or(z.literal("")),
  deliveryAddress: addressSchema,
  deliveryNotes: z.string().trim().max(1000).optional().or(z.literal("")),
  /** For the driver, not about the patient. Never clinical — that is the public form's `allergies`. */
  driverNotes: z.string().trim().max(500).optional().or(z.literal("")),
  transferFromPharmacyName: z.string().trim().max(150).optional().or(z.literal("")),
  transferFromPhone: z.string().trim().max(30).optional().or(z.literal("")),
  transferPrescriptionNumber: z.string().trim().max(60).optional().or(z.literal("")),
  /**
   * The day the pharmacy wants it delivered. Blank means as soon as
   * possible. Compared against today in the business time zone, not the
   * browser's: a pharmacy on a laptop set to another zone should not be
   * told that this morning is in the past.
   */
  scheduledFor: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date")
    .refine((d) => d >= businessDay(), "That day has already passed")
    .refine((d) => d <= shiftDay(businessDay(), MAX_DAYS_AHEAD), `Book at most ${MAX_DAYS_AHEAD} days ahead`)
    .optional()
    .or(z.literal("")),
  /** Pharmacy attests the patient consented (by phone / in person) to delivery via GetMed. */
  consentConfirmed: z.literal(true, { error: "Confirm the patient consented" }),
  /** How the bag has to be handled — the same three answers marking an order ready asks. */
  requiresRefrigeration: z.boolean().optional().default(false),
  hasNarcotics: z.boolean().optional().default(false),
  /** The driver brings the paper prescription back from the patient. */
  collectPrescription: z.boolean().optional().default(false),
  /** Blank means nothing is collected, which is not the same as collecting $0. */
  cashToCollect: optionalNumberField(z.number().min(0, "Enter zero or more").max(CASH_MAX, "That is too much to collect at a door"), "Enter the amount to collect").optional(),
});
export type ManualOrderRow = z.infer<typeof manualOrderRowSchema>;

export const manualOrdersSchema = z.object({ orders: z.array(manualOrderRowSchema).min(1, "Add at least one order").max(20, "Up to 20 orders at a time") });
