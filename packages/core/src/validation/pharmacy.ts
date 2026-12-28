import { z } from "zod";
import { optionalNumberField, phoneSchema } from "./common";
import { normalizeHexColor } from "../theme";

export const hoursSchema = z.record(
  z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
  z.object({ open: z.string().regex(/^\d{2}:\d{2}$/), close: z.string().regex(/^\d{2}:\d{2}$/), closed: z.boolean().optional() }),
);

export const signupStep1Schema = z.object({
  name: z.string().trim().min(2).max(120),
  addressLine: z.string().trim().min(5).max(200),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  postalCode: z.string().trim().max(10).optional().or(z.literal("")),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  phone: phoneSchema,
  email: z.string().trim().email(),
});

export const signupStep2Schema = z.object({
  licenseNumber: z.string().trim().min(2).max(60),
  licenseCollege: z.string().trim().min(2).max(120).default("Ontario College of Pharmacists"),
  picName: z.string().trim().min(2).max(120),
  picLicenseNumber: z.string().trim().min(2).max(60),
});

export const pharmacistSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  credentials: z.string().trim().max(200).optional().or(z.literal("")),
  yearsExperience: optionalNumberField(z.number().int().min(0).max(70), "Enter years of experience as a number").optional(),
  bio: z.string().trim().max(1000).optional().or(z.literal("")),
  languages: z.array(z.string().trim().max(40)).max(10).default([]),
  isMain: z.boolean().default(false),
  photoPath: z.string().max(300).optional().nullable(),
});

export const serviceSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().or(z.literal("")),
  price: optionalNumberField(z.number().min(0).max(10000), "Enter a price, for example 25.00").optional(),
  durationMinutes: optionalNumberField(z.number().int().min(0).max(600), "Enter a duration in minutes").optional(),
});

/**
 * What a pharmacy charges per consultation topic, keyed by issue id. A missing
 * key or a blank value means no fee, which is what every topic was before
 * consultations carried a price.
 */
export const issuePricesSchema = z
  .record(z.string().uuid(), optionalNumberField(z.number().min(0).max(10000), "Enter a price, for example 25.00"))
  .default({});

/**
 * How many steps signup has: Business, Pharmacists & consultations, Services,
 * Review. Licensing, delivery options and branding were all removed — each is
 * either verified out of band or editable later from the account, and together
 * they were most of the reason registrations were abandoned. Hours came back:
 * a counter whose opening times are a guess is one drivers are sent to at the
 * wrong hour, and the guess was wrong often enough to be worth the step.
 */
export const SIGNUP_STEPS = 5;

/** Consultation topics, now collected on the pharmacists step. */
export const signupIssuesSchema = z.object({
  issueIds: z.array(z.string().uuid()).max(100).default([]),
  issuePrices: issuePricesSchema,
});

export const signupStep5Schema = z.object({
  hours: hoursSchema,
  deliveryRadiusKm: optionalNumberField(z.number().min(0).max(200), "Enter a delivery radius in km").optional(),
  estimatedDeliveryTime: z.string().trim().max(60).optional().or(z.literal("")),
  offersDelivery: z.boolean().default(true),
  offersTransfer: z.boolean().default(true),
  offersConsultation: z.boolean().default(true),
  acceptedInsurance: z.array(z.string().trim().max(60)).max(30).default([]),
  accessibilityNotes: z.string().trim().max(500).optional().or(z.literal("")),
  issueIds: z.array(z.string().uuid()).max(100).default([]),
  issuePrices: issuePricesSchema,
});

/**
 * The one colour a pharmacy picks for its public page. Normalised to `#rrggbb`
 * so it matches the column's check constraint and the palette maths; blank
 * means "no pick", and the page falls back to the GetMed teal.
 */
export const themeColorSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return null;
    const hex = normalizeHexColor(v);
    if (!hex) {
      ctx.addIssue({ code: "custom", message: "Enter a colour as a hex code, for example #2a9d8f" });
      return z.NEVER;
    }
    return hex;
  })
  .nullable()
  .optional();

export const signupStep6Schema = z.object({
  tagline: z.string().trim().max(120).optional().or(z.literal("")),
  bio: z.string().trim().max(2000).optional().or(z.literal("")),
  logoPath: z.string().max(300).optional().nullable(),
  coverPath: z.string().max(300).optional().nullable(),
  themeColor: themeColorSchema,
});
