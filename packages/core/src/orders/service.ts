import { createServiceClient, type ServiceClient } from "@getmed/db/service";
import { dropFromPendingHandovers } from "./handover";
import { collectionRowsFor, recordCollections } from "../collections/service";
import type { DeliveryZone, OrderInsert, OrderRow, OrderStatus } from "@getmed/db/types";
import { CASH_MAX } from "../validation/cash";
import { AppError, ForbiddenError, InvalidTransitionError, NotFoundError } from "../errors";
import { businessDay, formatCurrency, orderTypeLabel, shortId, startOfBusinessDay, statusLabel } from "../format";
import { inngest, orderCreated, orderResponded } from "../inngest/client";
import { resolveCollection, type CollectionAnswers } from "./collection";
import { actorNameFor, logOrderEvent } from "./events";
import { chargeDelivery, chargeFailedDelivery, chargeRefrigeration, deliveryChargesFor, repriceOrderCharges } from "./charges";
import { ensureOrderRoute } from "./distance";
import { adminTarget, notify } from "../notifications/dispatch";
import { pushToAdmins, pushToDriver, pushToManagers } from "../notifications/push";
import { dispatchPush } from "../notifications/dispatch-push";
import { savePatient } from "../patients";
import { REMOTE_ZONE, loadPricingContext, resolvePricing, resolveZone, round2, zoneLabel, zonePatch, type FixedZone } from "../pricing";
import { isLaunched, getPlatformSettings } from "../settings";
import { ESCALATION_STATUSES, IN_CAR_STATUSES, IN_FLIGHT_STATUSES, TRANSITIONS, canTransition, cancellationEscalates, type Actor, type OrderAction } from "./state-machine";

/**
 * The amount to store, with zero stored as nothing.
 *
 * A pharmacy that ticks "collect cash" and then types 0 means there is
 * nothing to collect, not that there is a collection of zero. Stored as a
 * 0 it satisfies every `!= null` test downstream, which is how "Collect
 * $0.00" reached a driver's card, and how an order with no real collection
 * still took the collection path on delivery.
 */
function cashToStore(cash: number | null | undefined): number | null {
  if (cash == null || !Number.isFinite(cash) || cash <= 0) return null;
  return round2(cash);
}

type Ctx = { db?: ServiceClient };

function dbOf(ctx: Ctx): ServiceClient {
  return ctx.db ?? createServiceClient();
}

async function loadOrder(db: ServiceClient, orderId: string): Promise<OrderRow> {
  const { data, error } = await db.from("orders").select("*").eq("id", orderId).maybeSingle();
  if (error) throw error;
  if (!data) throw new NotFoundError("Order not found");
  return data;
}

async function loadPharmacy(db: ServiceClient, pharmacyId: string) {
  const { data } = await db
    .from("pharmacies")
    .select("id, name, phone, email, address_line, city, notify_sms, notify_email, estimated_delivery_time")
    .eq("id", pharmacyId)
    .maybeSingle();
  return data;
}

async function logEvent(
  db: ServiceClient,
  order: OrderRow,
  action: string,
  to: OrderStatus | null,
  actorRole: string,
  actorId: string | null,
  note?: string | null,
  subjectName?: string | null,
) {
  await logOrderEvent(db, order, { action, to, actorRole, actorId, note, subjectName });
}

/**
 * Apply a state-machine transition atomically. The UPDATE is guarded by
 * `.eq("status", from)` so two concurrent actors cannot both succeed.
 */
async function transition(
  db: ServiceClient,
  order: OrderRow,
  action: OrderAction,
  actor: Actor,
  actorId: string | null,
  patch: Partial<OrderRow>,
  note?: string | null,
  /** The person it was done to, where there is one: the driver assigned. */
  subjectName?: string | null,
): Promise<OrderRow> {
  if (!canTransition(action, order.status, actor)) {
    throw new InvalidTransitionError(order.status, TRANSITIONS[action].to);
  }
  const to = TRANSITIONS[action].to;
  const { data, error } = await db
    .from("orders")
    .update({ ...patch, status: to })
    .eq("id", order.id)
    .eq("status", order.status)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new InvalidTransitionError(order.status, to);
  await logEvent(db, order, action, to, actor, actorId, note, subjectName);
  // Every status change, to every dispatcher, from the one place they all
  // pass through. Hooked here rather than at each call site because "every
  // status change" is a promise that a list of call sites quietly breaks the
  // first time somebody adds an eleventh transition.
  await notifyDispatch(db, data, to, actorId);
  return data;
}

/**
 * Tells dispatch where an order has got to.
 *
 * Tagged by order, so a lock screen carries one line per order that keeps up
 * rather than a column of them. No patient name: this sits on a lock screen
 * nobody has unlocked, and an order id and a pharmacy are enough to act on.
 */
async function notifyDispatch(db: ServiceClient, order: OrderRow, to: OrderStatus, actorId: string | null) {
  const [pharmacy, driverName] = await Promise.all([
    loadPharmacy(db, order.pharmacy_id),
    driverNameOf(db, order.assigned_driver_id),
  ]);
  await pushToManagers(
    db,
    {
      ...dispatchPush(to, {
        reference: shortId(order.id),
        pharmacyName: pharmacy?.name,
        driverName,
        city: order.delivery_city,
      }),
      url: `/?order=${order.id}`,
      tag: `order-${order.id}`,
    },
    { exceptUserId: actorId, context: { event: `order.${to}`, audience: "managers", orderId: order.id } },
  );
}

/**
 * The driver's name for a notification, or null.
 *
 * Looked up rather than carried, because the one thing every one of these
 * messages needs is who did it, and the order only holds an id. Failure is
 * null and not an exception: a nameless notification still beats a status
 * change that threw on its way to a lock screen.
 */
async function driverNameOf(db: ServiceClient, driverId: string | null): Promise<string | null> {
  if (!driverId) return null;
  const { data } = await db.from("drivers").select("name").eq("id", driverId).maybeSingle();
  return data?.name ?? null;
}

function assertPharmacyOwns(order: OrderRow, pharmacyId: string) {
  if (order.pharmacy_id !== pharmacyId) throw new ForbiddenError("This order belongs to another pharmacy");
}

function assertDriverAssigned(order: OrderRow, driverId: string) {
  if (order.assigned_driver_id !== driverId) throw new ForbiddenError("This order is not assigned to you");
}

async function escalate(db: ServiceClient, order: OrderRow) {
  if (!ESCALATION_STATUSES.includes(order.status)) return order;
  const { data } = await db
    .from("orders")
    .update({ escalated_at: new Date().toISOString(), escalation_status: "open" })
    .eq("id", order.id)
    .select("*")
    .single();
  return data ?? order;
}

// ---------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------

/** Patient submission (after OTP verification). Starts the SLA timer + notifies pharmacy. */
export async function createOrder(input: OrderInsert, ctx: Ctx = {}): Promise<OrderRow> {
  const db = dbOf(ctx);
  // Before launch the public site shows a coming-soon page, but a direct link
  // or an old tab would otherwise still reach here. Refusing at the point of
  // creation is what makes the launch switch real rather than cosmetic.
  const settings = await getPlatformSettings(db);
  if (!isLaunched(settings)) throw new AppError("GetMed is not open for orders yet", 403);

  // `listed` is the per-pharmacy version of the same switch: an unlisted
  // pharmacy is approved and working, but its public page is a preview and
  // the buttons on it are disabled. This is what makes that true rather than
  // cosmetic, the same way the launch check above does.
  const { data: pharmacy } = await db.from("pharmacies").select("id, status, listed").eq("id", input.pharmacy_id).maybeSingle();
  if (!pharmacy || pharmacy.status !== "approved" || !pharmacy.listed) {
    throw new AppError("This pharmacy is not accepting orders", 400);
  }

  const { data, error } = await db.from("orders").insert(input).select("*").single();
  if (error) throw error;
  await db.from("order_events").insert({
    order_id: data.id,
    from_status: null,
    to_status: "pending",
    action: "create",
    actor_role: "patient",
  });
  return data;
}

/** Called once the patient's phone is verified: marks verified, notifies pharmacy, starts SLA timer. */
export async function activateOrder(orderId: string, ctx: Ctx = {}): Promise<OrderRow> {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  if (order.phone_verified_at) return order;
  const settings = await getPlatformSettings(db);

  // The window is snapshotted here, not read back later: the Inngest timer
  // below is scheduled with this value, so an admin changing the platform
  // setting must not move a deadline that has already been committed to.
  const { data, error } = await db
    .from("orders")
    .update({ phone_verified_at: new Date().toISOString(), sla_minutes: settings.sla_minutes })
    .eq("id", orderId)
    .select("*")
    .single();
  if (error) throw error;
  const pharmacy = await loadPharmacy(db, order.pharmacy_id);

  // The SLA clock is independent of pricing, so it starts straight away.
  const sla = inngest.send(orderCreated.create({ orderId, slaMinutes: settings.sla_minutes })).catch((e) => {
    console.error("[inngest] failed to schedule SLA timer", e instanceof Error ? e.message : e);
  });

  // Distance first, because the zone is worked out from it, then price — both
  // before the pharmacy is told, so the order never appears without its price.
  // Neither may block the order: a failure just leaves it for an admin.
  await ensureOrderRoute(db, orderId).catch((e) => {
    console.error("[route] failed to compute delivery distance", e instanceof Error ? e.message : e);
  });
  const priced = await priceOrder(db, orderId);

  await Promise.all([
    sla,
    pharmacy
      ? notify(
          db,
          "order.new",
          { phone: pharmacy.notify_sms ? pharmacy.phone : null, email: pharmacy.notify_email ? pharmacy.email : null },
          { pharmacyName: pharmacy.name, orderId: shortId(orderId), orderType: order.order_type, patientName: order.patient_name, slaMinutes: settings.sla_minutes },
        )
      : Promise.resolve(),
    // The pharmacy has to act on it, but the admin has to watch it: if it is
    // not accepted inside the SLA window they are the one who picks it up.
    pushToAdmins(db, {
      title: `New order ${shortId(orderId)}`,
      body: `${pharmacy?.name ?? "A pharmacy"} · ${orderTypeLabel(order.order_type).toLowerCase()}`,
      url: `/orders/${orderId}`,
      tag: `order-${orderId}`,
    }, { event: "order.created", audience: "admins", orderId }),
    // Dispatch watches an order from the moment it exists, not from the
    // moment it needs a driver: a pharmacy sitting on one is their problem
    // before it is anyone's.
    // No transition fires when an order is created, so the hook never sees
    // this one — and it is the first thing dispatch wants to know about.
    pushToManagers(db, {
      ...dispatchPush("pending", {
        reference: shortId(orderId),
        pharmacyName: pharmacy?.name,
        city: order.delivery_city,
      }),
      url: `/?order=${orderId}`,
      tag: `order-${orderId}`,
    }, { context: { event: "order.created", audience: "managers", orderId } }),
  ]);
  return priced ?? data;
}

export type ManualOrderInput = {
  orderType: "new" | "transfer" | "otc";
  /** The pharmacy's saved patient, where this was ordered for one. */
  patientId?: string | null;
  /** The pharmacy attests the patient agreed to be texted about this. */
  consentConfirmed?: boolean;
  patientName: string;
  patientPhone: string;
  patientDob?: string | null;
  deliveryAddress: { line: string; city?: string | null; postalCode?: string | null; lat?: number | null; lng?: number | null };
  deliveryNotes?: string | null;
  /** For the driver, not about the patient; printed on the delivery slip. */
  driverNotes?: string | null;
  transferFromPharmacyName?: string | null;
  transferFromPhone?: string | null;
  transferPrescriptionNumber?: string | null;
  /**
   * The day the pharmacy wants it delivered, `YYYY-MM-DD`.
   *
   * Omitted means as soon as possible. A pharmacy holding a prescription
   * for Thursday can say so, instead of entering it on Thursday morning or
   * letting it sit on the dispatch board for three days looking late.
   */
  scheduledFor?: string | null;
  /** The handling answers marking an order ready asks for. */
  requiresRefrigeration?: boolean;
  hasNarcotics?: boolean;
  /** The driver brings the paper prescription back from the patient. */
  collectPrescription?: boolean;
  cashToCollect?: number | null;
};

export type StaffOrderInput = ManualOrderInput & {
  /** Which pharmacy this is for and will be billed. */
  pharmacyId: string;
  /** Typed, not computed. See createStaffOrder for why. */
  deliveryFee: number;
  /** Optional. Only for grouping on the invoice; not what sets the price. */
  zone?: DeliveryZone | null;
  /** Why GetMed is raising this, kept against the order. */
  reason: string;
};

/**
 * GetMed raises an order on a pharmacy's behalf (source = 'staff').
 *
 * The case this exists for: a delivery failed, the patient rings and asks
 * for it somewhere else, and a dispatcher sends it out again to a new
 * address. The price is typed rather than computed because the engine
 * prices the counter to a patient, and this trip is neither — it may start
 * from wherever the driver got to, and it is going somewhere the pharmacy
 * never quoted on.
 *
 * That last part is why `reason` is required and why the source is its own
 * value rather than 'manual'. The pharmacy is billed for a trip it did not
 * agree to, so the order has to say, in its own row, who raised it and what
 * they were told — and the invoice has to show it was ours, not theirs.
 *
 * Consent is attested by GetMed here, where a manual order's is attested by
 * the pharmacy. Same timestamp, different person behind it; `created_by`
 * and `created_reason` are the difference.
 */
export async function createStaffOrder(userId: string, input: StaffOrderInput, ctx: Ctx = {}): Promise<OrderRow> {
  const db = dbOf(ctx);
  const pharmacy = await loadPharmacy(db, input.pharmacyId);
  if (!pharmacy) throw new NotFoundError("Pharmacy not found");
  const reason = input.reason.trim();
  if (reason.length < 4) throw new AppError("Say why GetMed is raising this order");
  if (!Number.isFinite(input.deliveryFee) || input.deliveryFee < 0) {
    throw new AppError("Enter the delivery price for this order");
  }

  const patientId = await linkPatient(db, input.pharmacyId, input);
  const now = new Date().toISOString();
  const a = input.deliveryAddress;
  const fee = round2(input.deliveryFee);
  const { data, error } = await db
    .from("orders")
    .insert({
      pharmacy_id: input.pharmacyId,
      order_type: input.orderType,
      source: "staff",
      created_by: userId,
      created_reason: reason,
      status: "ready_for_delivery",
      scheduled_for: input.scheduledFor || null,
      accepted_at: now,
      ready_at: now,
      phone_verified_at: now,
      consent_given_at: now,
      patient_name: input.patientName,
      patient_phone: input.patientPhone,
      patient_dob: input.patientDob || null,
      delivery_address_line: a.line,
      delivery_city: a.city ?? null,
      delivery_postal_code: a.postalCode ?? null,
      delivery_location: a.lat != null && a.lng != null ? `SRID=4326;POINT(${a.lng} ${a.lat})` : null,
      delivery_notes: input.deliveryNotes || null,
      driver_notes: input.driverNotes || null,
      requires_refrigeration: input.requiresRefrigeration ?? false,
      has_narcotics: input.hasNarcotics ?? false,
      collect_prescription: input.collectPrescription ?? false,
      patient_id: patientId,
      cash_to_collect: cashToStore(input.cashToCollect),
      transfer_from_pharmacy_name: input.transferFromPharmacyName || null,
      transfer_from_phone: input.transferFromPhone || null,
      transfer_prescription_number: input.transferPrescriptionNumber || null,
      // Snapshotted here and never repriced: a typed price is a decision
      // somebody made, and a later pricing change must not overwrite it.
      delivery_type: input.zone ?? null,
      delivery_type_set_at: now,
      delivery_fee_charged: fee,
      delivery_price_source: "manual",
    })
    .select("*")
    .single();
  if (error) throw error;

  await db.from("order_events").insert([
    { order_id: data.id, from_status: null, to_status: "pending", action: "create_staff", actor_role: "manager", actor_id: userId, note: reason },
    { order_id: data.id, from_status: "pending", to_status: "accepted", action: "accept", actor_role: "manager", actor_id: userId, note: "Raised by GetMed on the pharmacy's behalf" },
    { order_id: data.id, from_status: "accepted", to_status: "ready_for_delivery", action: "mark_ready", actor_role: "manager", actor_id: userId, note: "Ready on entry" },
  ]);

  // Distance for the map and the driver's route — never for the price, which
  // is already set. A failure here leaves a pin off a map, not a free order.
  await ensureOrderRoute(db, data.id).catch((e) => {
    console.error("[route] failed to compute delivery distance", e instanceof Error ? e.message : e);
  });

  const handlingNote = [
    input.requiresRefrigeration ? "cold chain" : null,
    input.hasNarcotics ? "narcotics" : null,
    cashToStore(input.cashToCollect) ? "cash to collect" : null,
  ].filter(Boolean).join(" · ");
  await Promise.all([
    notify(db, "order.status", { phone: data.patient_phone }, {
      orderId: shortId(data.id),
      status: "ready for delivery",
      pharmacyName: pharmacy.name,
      estimatedTime: pharmacy.estimated_delivery_time ?? "same day",
    }, { channels: ["sms"] }),
    pushToAdmins(db, {
      title: `Raised by GetMed — ${shortId(data.id)}`,
      body: `${pharmacy.name}${handlingNote ? ` · ${handlingNote}` : ""} · ${formatCurrency(fee)}`,
      url: `/orders/${data.id}`,
      tag: `order-${data.id}`,
    }, { event: "order.ready", audience: "admins", orderId: data.id }),
    pushToManagers(db, {
      ...dispatchPush("ready_for_delivery", {
        reference: shortId(data.id),
        pharmacyName: pharmacy.name,
        city: data.delivery_city,
        handlingNote,
      }),
      url: `/?order=${data.id}`,
      tag: `order-${data.id}`,
    }, { exceptUserId: userId, context: { event: "order.ready", audience: "managers", orderId: data.id } }),
  ]);
  return data;
}

/**
 * Pharmacy enters an order it took by phone or in store (source = 'manual').
 * The pharmacy already holds the prescription, so there is no OTP and no SLA
 * timer; consent is attested by the pharmacy.
 *
 * It starts at `ready_for_delivery` rather than `accepted`. Accepting and
 * marking ready are the two things a pharmacy does to an order that arrived
 * from a patient, and it has already done both by the time it finishes this
 * form: it is holding the prescription, and the form asks the same three
 * handling questions that marking ready exists to collect. Leaving it at
 * `accepted` meant every manual order needed one more trip through a dialog
 * that had nothing left to ask, and until someone made that trip nothing
 * told an admin a driver was needed.
 *
 * Both timestamps are still written. The order really was accepted, at the
 * same moment it became ready, and anything measuring acceptance would
 * otherwise read a manual order as never accepted at all.
 */
/**
 * The saved patient this order belongs to, creating or updating it.
 *
 * Done here rather than in the form so that it cannot be got wrong. A
 * pharmacist who typed the details of somebody already on file gets neither
 * a duplicate nor an error: savePatient matches on the person key and
 * updates. One who picked from the dropdown gets that record, with the
 * address and date of birth refreshed from what they just sent.
 *
 * Never fatal. A patient record is a convenience for the next order; an
 * order that failed to place because the address book could not be written
 * is a delivery that did not happen.
 */
async function linkPatient(db: ServiceClient, pharmacyId: string, input: ManualOrderInput): Promise<string | null> {
  try {
    const a = input.deliveryAddress;
    const patient = await savePatient(
      db,
      pharmacyId,
      {
        name: input.patientName,
        phone: input.patientPhone,
        dob: input.patientDob ?? null,
        addressLine: a.line,
        city: a.city ?? null,
        postalCode: a.postalCode ?? null,
        lat: a.lat ?? null,
        lng: a.lng ?? null,
        // The pharmacist confirmed it on this order, so the patient has it
        // on file for the next one rather than being asked again from
        // scratch every time.
        smsConsent: input.consentConfirmed === true ? true : undefined,
      },
      input.patientId ?? undefined,
    );
    return patient.id;
  } catch (err) {
    console.error("[orders] patient not saved", err instanceof Error ? err.message : err);
    return input.patientId ?? null;
  }
}

export async function createManualOrder(pharmacyId: string, userId: string, input: ManualOrderInput, ctx: Ctx = {}): Promise<OrderRow> {
  const db = dbOf(ctx);
  const pharmacy = await loadPharmacy(db, pharmacyId);
  if (!pharmacy) throw new NotFoundError("Pharmacy not found");
  const patientId = await linkPatient(db, pharmacyId, input);
  const now = new Date().toISOString();
  const a = input.deliveryAddress;
  const { data, error } = await db
    .from("orders")
    .insert({
      pharmacy_id: pharmacyId,
      order_type: input.orderType,
      source: "manual",
      created_by: userId,
      status: "ready_for_delivery",
      scheduled_for: input.scheduledFor || null,
      accepted_at: now,
      ready_at: now,
      phone_verified_at: now,
      consent_given_at: now,
      patient_name: input.patientName,
      patient_phone: input.patientPhone,
      patient_dob: input.patientDob || null,
      delivery_address_line: a.line,
      delivery_city: a.city ?? null,
      delivery_postal_code: a.postalCode ?? null,
      delivery_location: a.lat != null && a.lng != null ? `SRID=4326;POINT(${a.lng} ${a.lat})` : null,
      delivery_notes: input.deliveryNotes || null,
      driver_notes: input.driverNotes || null,
      requires_refrigeration: input.requiresRefrigeration ?? false,
      has_narcotics: input.hasNarcotics ?? false,
      collect_prescription: input.collectPrescription ?? false,
      patient_id: patientId,
      cash_to_collect: cashToStore(input.cashToCollect),
      transfer_from_pharmacy_name: input.transferFromPharmacyName || null,
      transfer_from_phone: input.transferFromPhone || null,
      transfer_prescription_number: input.transferPrescriptionNumber || null,
    })
    .select("*")
    .single();
  if (error) throw error;
  // Written out step by step rather than as one jump, so the history reads
  // the same as an order that came from a patient and nothing downstream has
  // to special-case a status that appeared from nowhere.
  await db.from("order_events").insert([
    { order_id: data.id, from_status: null, to_status: "pending", action: "create_manual", actor_role: "pharmacy", actor_id: pharmacyId },
    { order_id: data.id, from_status: "pending", to_status: "accepted", action: "accept", actor_role: "pharmacy", actor_id: pharmacyId, note: "Entered manually by pharmacy" },
    { order_id: data.id, from_status: "accepted", to_status: "ready_for_delivery", action: "mark_ready", actor_role: "pharmacy", actor_id: pharmacyId, note: "Ready on entry" },
  ]);
  // Distance then price, same order as an online order: the zone comes from the
  // distance, and the pharmacy should see the price on its own order too.
  await ensureOrderRoute(db, data.id).catch((e) => {
    console.error("[route] failed to compute delivery distance", e instanceof Error ? e.message : e);
  });
  const priced = await priceOrder(db, data.id);

  // The same two things marking ready does, because that is what this now is:
  // the patient is told it is on its way, and an admin is told to find it a
  // driver. Without the second, a manual order would wait for somebody to
  // happen to look at the list.
  const handlingNote = [
    input.requiresRefrigeration ? "cold chain" : null,
    input.hasNarcotics ? "narcotics" : null,
    cashToStore(input.cashToCollect) ? "cash to collect" : null,
  ].filter(Boolean).join(" · ");
  await Promise.all([
    pushToAdmins(db, {
      title: `Ready for a driver — ${shortId(data.id)}`,
      body: `${pharmacy.name}${handlingNote ? ` · ${handlingNote}` : ""}`,
      url: `/orders/${data.id}`,
      tag: `order-${data.id}`,
    }, { event: "order.ready", audience: "admins", orderId: data.id }),
    // Entered straight at ready, so no transition fires and the hook never
    // sees it — yet this is the one a dispatcher most needs, because it is
    // already waiting for a driver.
    pushToManagers(db, {
      ...dispatchPush("ready_for_delivery", {
        reference: shortId(data.id),
        pharmacyName: pharmacy.name,
        city: data.delivery_city,
        handlingNote,
      }),
      url: `/?order=${data.id}`,
      tag: `order-${data.id}`,
    }, { context: { event: "order.ready", audience: "managers", orderId: data.id } }),
  ]);
  await notify(db, "order.status", { phone: data.patient_phone }, {
    orderId: shortId(data.id),
    status: "ready for delivery",
    pharmacyName: pharmacy.name,
    estimatedTime: pharmacy.estimated_delivery_time ?? "same day",
  }, { channels: ["sms"] });
  return priced ?? data;
}

export async function acceptOrder(orderId: string, pharmacyId: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertPharmacyOwns(order, pharmacyId);
  const updated = await transition(db, order, "accept", "pharmacy", pharmacyId, { accepted_at: new Date().toISOString() });
  await inngest.send(orderResponded.create({ orderId })).catch(() => undefined);
  const pharmacy = await loadPharmacy(db, pharmacyId);
  await notify(db, "order.status", { phone: order.patient_phone }, {
    orderId: shortId(orderId),
    status: statusLabel("accepted").toLowerCase(),
    pharmacyName: pharmacy?.name,
    estimatedTime: pharmacy?.estimated_delivery_time ?? "same day",
  }, { channels: ["sms"] });
  return updated;
}

export async function rejectOrder(orderId: string, pharmacyId: string, reason: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertPharmacyOwns(order, pharmacyId);
  if (!reason.trim()) throw new AppError("A rejection reason is required");
  let updated = await transition(db, order, "reject", "pharmacy", pharmacyId, {
    rejection_reason: reason.trim(),
    rejected_at: new Date().toISOString(),
  }, reason);
  updated = await escalate(db, updated);
  await inngest.send(orderResponded.create({ orderId })).catch(() => undefined);
  const pharmacy = await loadPharmacy(db, pharmacyId);
  // Admin is notified; the pharmacy never re-contacts the patient.
  await notify(db, "order.rejected", adminTarget(), {
    orderId: shortId(orderId),
    pharmacyName: pharmacy?.name,
    patientName: order.patient_name,
    patientPhone: order.patient_phone,
    rejectionReason: reason,
  });
  // No patient name or address in a push: it sits on a lock screen, and the
  // order page behind the tap already needs a signed-in admin.
  await pushToAdmins(db, {
    title: `Order ${shortId(orderId)} rejected`,
    body: `${pharmacy?.name ?? "A pharmacy"} turned it down. Needs reassigning.`,
    url: `/orders/${orderId}`,
  }, { event: "order.rejected", audience: "admins", orderId });
  return updated;
}

/** What the pharmacy tells us about the bag as it hands it over. */
export type HandlingInput = {
  requiresRefrigeration: boolean;
  hasNarcotics: boolean;
  /** Null when nothing is collected at the door. */
  cashToCollect: number | null;
};

export async function markReady(orderId: string, pharmacyId: string, handling: HandlingInput, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertPharmacyOwns(order, pharmacyId);
  if (
    handling.cashToCollect != null &&
    (!Number.isFinite(handling.cashToCollect) || handling.cashToCollect < 0 || handling.cashToCollect > CASH_MAX)
  ) {
    throw new AppError("Enter the amount to collect, or clear it if nothing is owed");
  }
  const updated = await transition(db, order, "mark_ready", "pharmacy", pharmacyId, {
    ready_at: new Date().toISOString(),
    requires_refrigeration: handling.requiresRefrigeration,
    has_narcotics: handling.hasNarcotics,
    cash_to_collect: cashToStore(handling.cashToCollect),
  });
  const pharmacy = await loadPharmacy(db, pharmacyId);
  // Nothing else moves until an admin assigns a driver, so this is the one
  // admin notification that is a job rather than news. The handling flags
  // ride along because they decide which driver can take it.
  const handlingNote = [
    handling.requiresRefrigeration ? "cold chain" : null,
    handling.hasNarcotics ? "narcotics" : null,
    handling.cashToCollect ? "cash to collect" : null,
  ].filter(Boolean).join(" · ");
  await pushToAdmins(db, {
    title: `Ready for a driver — ${shortId(orderId)}`,
    body: `${pharmacy?.name ?? "A pharmacy"}${handlingNote ? ` · ${handlingNote}` : ""}`,
    url: `/orders/${orderId}`,
    tag: `order-${orderId}`,
  }, { event: "order.ready", audience: "admins", orderId });
  await notify(db, "order.status", { phone: order.patient_phone }, {
    orderId: shortId(orderId),
    status: "ready for delivery",
    pharmacyName: pharmacy?.name,
    estimatedTime: pharmacy?.estimated_delivery_time ?? "same day",
  }, { channels: ["sms"] });
  return updated;
}

export async function cancelOrder(orderId: string, pharmacyId: string, reason: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertPharmacyOwns(order, pharmacyId);
  if (!reason.trim()) throw new AppError("A cancellation reason is required");
  let updated = await transition(db, order, "cancel", "pharmacy", pharmacyId, {
    cancellation_reason: reason.trim(),
    cancelled_at: new Date().toISOString(),
  }, reason);
  // A pharmacy cancelling an order it typed in itself is not an escalation:
  // that patient is theirs, and they are the ones who will tell them.
  if (cancellationEscalates(updated.source)) updated = await escalate(db, updated);
  const pharmacy = await loadPharmacy(db, pharmacyId);
  await notify(db, "order.cancelled", adminTarget(), {
    orderId: shortId(orderId),
    pharmacyName: pharmacy?.name,
    patientName: order.patient_name,
    patientPhone: order.patient_phone,
    cancellationReason: reason,
  });
  await pushToAdmins(db, {
    title: `Order ${shortId(orderId)} cancelled`,
    body:
      updated.source === "manual"
        ? `${pharmacy?.name ?? "A pharmacy"} cancelled an order they raised.`
        : `${pharmacy?.name ?? "A pharmacy"} cancelled after accepting.`,
    url: `/orders/${orderId}`,
  }, { event: "order.cancelled", audience: "admins", orderId });
  return updated;
}

export type DeliveryZoneInput = { zone: DeliveryZone; remotePrice?: number | null };

/**
 * Prices an order the moment it arrives, before the pharmacy sees it.
 *
 * Zones 1-4 land on a final price with nobody touching them. Zone 5 stores the
 * quoted span instead, for an admin to confirm within. Nothing here throws: a
 * pricing failure must never block an order from reaching the pharmacy, it just
 * leaves the order for an admin to price by hand.
 */
export async function priceOrder(db: ServiceClient, orderId: string): Promise<OrderRow | null> {
  try {
    // Reloaded rather than passed in: the driving distance is written moments
    // earlier by ensureOrderRoute, and pricing depends on it.
    const order = await loadOrder(db, orderId);
    const ctx = await loadPricingContext(db, order.pharmacy_id);
    const resolution = resolveZone(ctx, order);
    const { data } = await db.from("orders").update(zonePatch(resolution)).eq("id", orderId).select("*").maybeSingle();
    return data ?? order;
  } catch (e) {
    console.error("[pricing] could not price order", orderId, e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Admin sets or corrects an order's delivery zone.
 *
 * Zones 1-4 take the pharmacy's configured price (or the platform default).
 * Zone 5 takes a price the admin confirms, which must sit inside the span the
 * pharmacy was quoted — the pharmacy accepted on that range, so a price above
 * its ceiling would bill them for something they never saw.
 *
 * The resolved price is snapshotted immediately, so later pricing changes never
 * reprice an order that has already been quoted.
 *
 * Allowed at any status. It used to be refused once the driver had the
 * parcel, which assumed the only reason to set a zone was to quote one —
 * but the commoner reason is that the wrong one was picked, and that does
 * not stop being true when the van pulls away. Anything already billed is
 * brought into line with the new price, so a correction after delivery
 * reaches the pharmacy's invoice instead of leaving two numbers that
 * disagree.
 */
export async function setDeliveryZone(orderId: string, input: DeliveryZoneInput, adminId: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);

  let price: number;
  if (input.zone === REMOTE_ZONE) {
    // Zone 5 prices itself from the distance. An amount is only read when an
    // admin deliberately types one over it, for a run the distance misjudges.
    if (input.remotePrice != null) {
      if (!Number.isFinite(input.remotePrice) || input.remotePrice < 0) {
        throw new AppError("Enter a valid price for this remote delivery");
      }
      price = round2(input.remotePrice);
    } else {
      const ctx = await loadPricingContext(db, order.pharmacy_id);
      const resolution = resolveZone(ctx, {
        delivery_postal_code: order.delivery_postal_code,
        delivery_distance_m: order.delivery_distance_m,
      });
      if (resolution.source !== "remote") {
        throw new AppError("This delivery has no measured distance, so a price has to be entered");
      }
      price = resolution.price;
    }
  } else {
    const pricing = await resolvePricing(db, order.pharmacy_id);
    price = pricing[input.zone as FixedZone].price;
  }

  const { data, error } = await db
    .from("orders")
    .update({
      delivery_type: input.zone,
      delivery_type_set_at: new Date().toISOString(),
      delivery_fee_charged: price,
      // An admin touching the price makes it a decision, not an inference.
      delivery_price_source: input.zone === REMOTE_ZONE ? "remote" : "manual",
    })
    .eq("id", orderId)
    .select("*")
    .single();
  if (error) throw error;

  // Billing is derived from order_charges, so a corrected zone only reaches
  // the invoice if the rows already raised against this order follow it.
  const repriced = await repriceOrderCharges(db, data);

  await logEvent(
    db,
    order,
    "set_delivery_zone",
    null,
    "admin",
    adminId,
    `${zoneLabel(input.zone)} · ${formatCurrency(price)}${repriced > 0 ? ` · ${repriced} charge${repriced === 1 ? "" : "s"} repriced` : ""}`,
  );
  return data;
}

/** Admin manually assigns (or re-assigns before pickup) a driver. */
export async function assignDriver(
  orderId: string,
  driverId: string,
  actorId: string,
  ctx: Ctx = {},
  /** Who is doing it. A dispatcher is recorded as themselves, not as an admin. */
  actor: "admin" | "manager" = "admin",
) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  // A price, not a zone. The point of the guard is that nobody drives a
  // delivery nobody has costed; a staff order is priced by hand and may
  // carry no zone at all, and refusing it would have been the guard
  // misreading its own purpose.
  if (order.delivery_fee_charged == null) {
    throw new AppError("Set the delivery price before assigning a driver", 409, "delivery_price_required");
  }
  const { data: driver } = await db.from("drivers").select("*").eq("id", driverId).eq("active", true).maybeSingle();
  if (!driver) throw new NotFoundError("Driver not found or inactive");
  const updated = await transition(db, order, "assign_driver", actor, actorId, {
    assigned_driver_id: driverId,
    assigned_at: new Date().toISOString(),
  }, null, driver.name);
  const pharmacy = await loadPharmacy(db, order.pharmacy_id);
  await Promise.all([
    notify(db, "driver.assigned", { phone: driver.phone, email: driver.email }, {
      orderId: shortId(orderId),
      pharmacyName: pharmacy?.name,
      pharmacyAddress: [pharmacy?.address_line, pharmacy?.city].filter(Boolean).join(", "),
      deliveryAddress: [order.delivery_address_line, order.delivery_city].filter(Boolean).join(", "),
    }),
    pushToDriver(db, driverId, {
      title: `New order assigned for ${pharmacy?.name ?? "a pharmacy"}`,
      body: [shortId(orderId), order.delivery_city].filter(Boolean).join(" · "),
      url: `/orders/${orderId}`,
      tag: `order-${orderId}`,
    }, { event: "driver.assigned", audience: "driver", orderId }),
    // Dispatch has answered the question any pending handover was asking.
    dropFromPendingHandovers(db, orderId, { role: actor, id: actorId }, driver.name),
  ]);
  return updated;
}

/**
 * Takes the order off whichever driver's planned round still holds it.
 *
 * Best effort on purpose. The delivery has already moved by the time this
 * runs, and a leftover stop is a line on a route screen that the next
 * optimization clears anyway — not a reason to fail a reassignment and
 * leave dispatch unsure whether it happened.
 */
async function dropRouteStop(db: ServiceClient, orderId: string): Promise<void> {
  const { error } = await db.from("driver_route_stops").delete().eq("order_id", orderId);
  if (error) console.error("[orders] route stop not cleared", error.message);
}

/** Tells a driver a delivery is no longer theirs, so they stop driving to it. */
async function tellDriverItIsGone(
  db: ServiceClient,
  driverId: string,
  orderId: string,
  body: string,
): Promise<void> {
  await pushToDriver(db, driverId, {
    title: `Delivery ${shortId(orderId)} is no longer yours`,
    body,
    url: "/",
  }, { event: "driver.unassigned", audience: "driver", orderId });
}

/**
 * Puts a delivery back in the ready queue with no driver on it.
 *
 * Before pickup only, which the state machine enforces: a parcel already in
 * a car cannot be un-collected, and a record saying nobody has it while a
 * driver does is worse than no record at all. For that case the delivery is
 * moved to another driver instead.
 *
 * The driver who had it is told, because the thing that actually stops a
 * wasted trip is their phone buzzing, not a row changing in a table.
 */
export async function unassignDriver(
  orderId: string,
  actorId: string,
  ctx: Ctx = {},
  actor: "admin" | "manager" = "admin",
) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  const previousId = order.assigned_driver_id;
  const { data: previous } = previousId
    ? await db.from("drivers").select("name").eq("id", previousId).maybeSingle()
    : { data: null };

  const updated = await transition(db, order, "unassign_driver", actor, actorId, {
    assigned_driver_id: null,
    assigned_at: null,
  }, previous?.name ? `taken off ${previous.name}` : null);

  await dropRouteStop(db, orderId);
  // Nobody is carrying it now, so there is nothing to hand over either.
  await dropFromPendingHandovers(db, orderId, { role: actor, id: actorId }, null);
  if (previousId) {
    await tellDriverItIsGone(db, previousId, orderId, "Dispatch has taken it back. Nothing to do.");
  }
  return updated;
}

/**
 * Moves a delivery from one driver to another, as staff rather than as the
 * driver handing it over.
 *
 * Two different acts wear one name here. Before pickup it is an ordinary
 * assignment, so it goes through the same transition as any other and the
 * new driver is notified the same way. After pickup the parcel is in
 * somebody's car: the status must not move, because the delivery really has
 * been collected, and all this records is who is now responsible for it.
 * The bag still has to change hands in the street — nothing here moves it,
 * and the screens that offer this say so.
 *
 * `reassigned_by` is left alone after pickup. It is a foreign key to
 * drivers, meaning "the driver who handed this over", and no driver did:
 * the order history carries the admin or dispatcher who really did it.
 */
export async function reassignDelivery(
  orderId: string,
  toDriverId: string,
  actorId: string,
  ctx: Ctx = {},
  actor: "admin" | "manager" = "admin",
) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  const fromId = order.assigned_driver_id;
  if (!fromId) throw new AppError("This delivery has no driver to move", 409);
  if (fromId === toDriverId) throw new AppError("That is already the driver on it");

  if (order.status === "assigned") {
    const updated = await assignDriver(orderId, toDriverId, actorId, { db }, actor);
    await dropRouteStop(db, orderId);
    await tellDriverItIsGone(db, fromId, orderId, "Dispatch moved it to another driver.");
    return updated;
  }

  if (!IN_CAR_STATUSES.includes(order.status)) {
    throw new AppError("This delivery can no longer be moved to another driver", 409);
  }

  const { data: target } = await db.from("drivers").select("*").eq("id", toDriverId).eq("active", true).maybeSingle();
  if (!target) throw new NotFoundError("Driver not found or inactive");
  const { data: previous } = await db.from("drivers").select("name").eq("id", fromId).maybeSingle();

  const { data, error } = await db
    .from("orders")
    .update({ assigned_driver_id: toDriverId, reassigned_at: new Date().toISOString() })
    .eq("id", orderId)
    // Guards the pair that matters: still this driver's, still in a car.
    .eq("assigned_driver_id", fromId)
    .in("status", [...IN_CAR_STATUSES])
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError("Someone else moved this delivery first", 409);

  await logEvent(db, order, "reassign", null, actor, actorId, `From ${previous?.name ?? "a driver"}`, target.name);
  await dropRouteStop(db, orderId);

  const pharmacy = await loadPharmacy(db, order.pharmacy_id);
  await Promise.all([
    notify(db, "driver.assigned", { phone: target.phone, email: target.email }, {
      orderId: shortId(orderId),
      pharmacyName: pharmacy?.name,
      pharmacyAddress: [pharmacy?.address_line, pharmacy?.city].filter(Boolean).join(", "),
      deliveryAddress: [order.delivery_address_line, order.delivery_city].filter(Boolean).join(", "),
    }),
    pushToDriver(db, toDriverId, {
      title: "Delivery moved to you",
      body: `Bag ${data.bag_number ?? "—"} is with ${previous?.name ?? "another driver"}. Arrange the handover.`,
      url: `/orders/${orderId}`,
    }, { event: "driver.moved", audience: "driver", orderId }),
    tellDriverItIsGone(db, fromId, orderId, `${target.name} is taking it. Hand the bag over.`),
    // The branch a handover actually collides with: the parcel is in a car,
    // which is the only state a handover can be raised from. Dispatch has
    // just decided where it goes, so the offer is over.
    dropFromPendingHandovers(db, orderId, { role: actor, id: actorId }, target.name),
  ]);
  return data;
}

/** Driver marks pickup. From here the pharmacy has no write access (enforced by the state machine). */
export async function pickUpOrder(orderId: string, driverId: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertDriverAssigned(order, driverId);
  // No text to the patient here. The parcel is off the counter, but it may
  // sit in the car for an hour while the driver works through the other
  // pharmacies — "on its way" would be a lie, and the one that mattered
  // would arrive too early to mean anything. startDelivery sends it.
  return transition(db, order, "pick_up", "driver", driverId, { picked_up_at: new Date().toISOString() });
}

/**
 * The driver sets off: this is the moment the patient is told.
 *
 * Separate from pickup because the two are hours apart on a round of twenty,
 * and a patient told "out for delivery" expects a doorbell, not a text to
 * file away until lunchtime.
 */
export async function startDelivery(orderId: string, driverId: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertDriverAssigned(order, driverId);
  const updated = await transition(db, order, "start_delivery", "driver", driverId, {
    out_for_delivery_at: new Date().toISOString(),
  });
  const [{ data: driver }, pharmacy] = await Promise.all([
    db.from("drivers").select("name").eq("id", driverId).maybeSingle(),
    loadPharmacy(db, order.pharmacy_id),
  ]);
  await notify(db, "order.out_for_delivery", { phone: order.patient_phone }, {
    orderId: shortId(orderId),
    driverName: driver?.name,
    pharmacyName: pharmacy?.name,
    estimatedTime: pharmacy?.estimated_delivery_time ?? "shortly",
  }, { channels: ["sms"] });
  return updated;
}

/**
 * Several at once, because a driver leaving a counter with six bags starts
 * six deliveries, not one.
 *
 * One at a time through the same transition, so the history and the patient's
 * text are identical however it was started. A delivery that cannot start —
 * someone moved it, it is already going — is reported rather than aborting
 * the rest: five started and one explained beats nothing happening.
 */
export async function startDeliveries(
  orderIds: string[],
  driverId: string,
  ctx: Ctx = {},
): Promise<{ started: string[]; failed: { orderId: string; error: string }[] }> {
  const db = dbOf(ctx);
  const started: string[] = [];
  const failed: { orderId: string; error: string }[] = [];
  for (const id of orderIds) {
    try {
      await startDelivery(id, driverId, { db });
      started.push(id);
    } catch (e) {
      failed.push({ orderId: id, error: e instanceof AppError ? e.message : "Could not start this delivery" });
    }
  }
  return { started, failed };
}

/**
 * Collects everything waiting for this driver at one pharmacy.
 *
 * One action because that is one event in the world: the driver is at the
 * counter and picks up five bags. Doing it five times is five chances to
 * stop halfway.
 *
 * Bag numbers are handed out here, continuing from the highest this driver
 * already used today, because here is where a parcel physically enters the
 * car and gets written on. Numbering at assignment instead would mean a
 * number on a screen for something not yet in their hands.
 */
export async function pickUpPharmacyOrders(
  pharmacyId: string,
  driverId: string,
  ctx: Ctx = {},
): Promise<{ orderId: string; bagNumber: number }[]> {
  const db = dbOf(ctx);
  // The statuses a pickup can actually happen from, taken from the state
  // machine rather than written out again here. This asked for
  // `ready_for_delivery`, which an order with a driver on it never is — it
  // became `assigned` the moment it was given to them — so the query matched
  // nothing and every "Pick up all" reported an empty counter.
  const { data: waiting, error } = await db
    .from("orders")
    .select("id")
    .eq("pharmacy_id", pharmacyId)
    .eq("assigned_driver_id", driverId)
    .in("status", [...TRANSITIONS.pick_up.from])
    .order("created_at");
  if (error) throw error;
  const pending = waiting ?? [];
  if (!pending.length) {
    // Not an error: a second tap, or a colleague who got there first.
    return [];
  }

  // Today's highest, so the numbering continues across pharmacies instead
  // of restarting at each counter and putting two number 1s in one car.
  //
  // Today here, not on the server: midnight UTC is seven the previous
  // evening in Toronto, so a morning round went on counting up from
  // yesterday's last bag instead of starting again at one.
  const since = startOfBusinessDay(businessDay());
  const { data: used } = await db
    .from("orders")
    .select("bag_number")
    .eq("assigned_driver_id", driverId)
    .gte("picked_up_at", since.toISOString())
    .not("bag_number", "is", null)
    .order("bag_number", { ascending: false })
    .limit(1);
  let next = (used?.[0]?.bag_number ?? 0) + 1;

  const out: { orderId: string; bagNumber: number }[] = [];
  for (const row of pending) {
    const order = await loadOrder(db, row.id);
    // One at a time, through the same transition every pickup uses, so the
    // history and the patient's text are identical however it was started.
    await db.from("orders").update({ bag_number: next }).eq("id", order.id);
    await pickUpOrder(order.id, driverId, { db });
    out.push({ orderId: order.id, bagNumber: next });
    next += 1;
  }
  return out;
}

/**
 * Driver completes delivery with proof. The price was fixed when the admin set
 * the delivery type, so it is not recalculated here.
 */
export async function deliverOrder(
  orderId: string,
  driverId: string,
  proof: {
    photoPath: string;
    signaturePath: string;
    note?: string | null;
    collection?: Partial<CollectionAnswers>;
  },
  ctx: Ctx = {},
) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertDriverAssigned(order, driverId);
  // The state machine stays here. The statement below enforces the same
  // rule again as a compare-and-set, but which actions are legal for which
  // actor is this module's to say, and a second copy of it in plpgsql
  // would be a second thing to keep right.
  if (!canTransition("deliver", order.status, "driver")) {
    throw new InvalidTransitionError(order.status, TRANSITIONS.deliver.to);
  }

  // Resolved against the order, not the client: a driver cannot record a
  // collection this delivery never asked for, and an unanswered question
  // stays null rather than becoming a no.
  const collection = resolveCollection(
    { cash: order.cash_to_collect, prescription: order.collect_prescription },
    proof.collection ?? {},
  );
  // Everything worked out before anything is written, because the write is
  // one statement and cannot stop halfway to ask.
  const [charges, actorName] = await Promise.all([
    deliveryChargesFor(db, order),
    actorNameFor(db, "driver", driverId),
  ]);
  const collectionRows = collectionRowsFor(order, collection);

  // The whole delivery — status, event, proof, collections, charges — in a
  // single transaction. It used to be five round trips with the status
  // committed on the first, so a failure in any of the other four left an
  // order delivered and something missing. Once that was the billing, and
  // the money was only found by reconciling a day's takings by hand.
  const { data, error } = await db.rpc("deliver_order_atomic", {
    p_order_id: orderId,
    p_expected_status: order.status,
    p_driver_id: driverId,
    p_delivered_at: new Date().toISOString(),
    p_actor_name: actorName,
    p_photo_path: proof.photoPath,
    p_signature_path: proof.signaturePath,
    p_note: proof.note?.trim() || null,
    p_collected_cash: collection.collected_cash,
    p_collected_cash_note: collection.collected_cash_note,
    p_collected_prescription: collection.collected_prescription,
    p_collected_prescription_note: collection.collected_prescription_note,
    p_collections: collectionRows,
    p_charges: charges,
  });
  if (error) {
    // The one failure the statement raises by hand: somebody else moved the
    // order first. Everything else is a real fault and goes up as it is.
    if (error.message?.includes("is no longer")) {
      throw new InvalidTransitionError(order.status, "delivered");
    }
    throw error;
  }
  const updated = data as unknown as OrderRow;

  // Outside the transaction, deliberately. A message that cannot be
  // unsent does not belong in something that can roll back, and a
  // notification failing must never undo a delivery that happened.
  const pharmacy = await loadPharmacy(db, order.pharmacy_id);
  await Promise.all([
    notifyDispatch(db, updated, "delivered", driverId),
    notify(db, "order.status", { phone: order.patient_phone }, {
      orderId: shortId(orderId),
      status: "delivered",
      pharmacyName: pharmacy?.name,
      estimatedTime: "completed",
    }, { channels: ["sms"] }),
    pharmacy
      ? notify(db, "order.status", { phone: pharmacy.notify_sms ? pharmacy.phone : null, email: pharmacy.notify_email ? pharmacy.email : null }, {
          orderId: shortId(orderId),
          status: "delivered",
          pharmacyName: pharmacy.name,
          estimatedTime: "completed",
        })
      : Promise.resolve(),
  ]);
  return updated;
}

export async function failDelivery(orderId: string, driverId: string, reason: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  assertDriverAssigned(order, driverId);
  if (!reason.trim()) throw new AppError("A failure reason is required");
  let updated = await transition(db, order, "fail", "driver", driverId, {
    failure_reason: reason.trim(),
    failed_at: new Date().toISOString(),
  }, reason);
  updated = await escalate(db, updated);
  // The trip happened, so the attempt is billable. See chargeFailedDelivery for
  // the share, which the admin sets on the Pricing page.
  const charged = await chargeFailedDelivery(db, updated);
  const pharmacy = await loadPharmacy(db, order.pharmacy_id);
  await notify(db, "order.delivery_failed", adminTarget(), {
    orderId: shortId(orderId),
    pharmacyName: pharmacy?.name,
    patientName: order.patient_name,
    patientPhone: order.patient_phone,
    failureReason: reason,
    amount: charged > 0 ? formatCurrency(charged) : undefined,
  });
  await pushToAdmins(db, {
    title: `Delivery failed — ${shortId(orderId)}`,
    body: reason,
    url: `/orders/${orderId}`,
  }, { event: "order.failed", audience: "admins", orderId });
  return updated;
}

/**
 * A failed delivery goes out again. The pharmacy or an admin puts it back in
 * the ready queue; the driver, pickup and failure are cleared, and the attempt
 * counter is bumped so the next trip bills separately from the one that failed.
 *
 * The charge for the failed attempt stands — that trip was made.
 */
export async function returnToDelivery(
  orderId: string,
  actor: "pharmacy" | "admin",
  actorId: string,
  note: string | null,
  ctx: Ctx = {},
) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  if (actor === "pharmacy") assertPharmacyOwns(order, actorId);
  if (order.status !== "failed") throw new AppError("Only a failed delivery can be sent out again", 409);

  const updated = await transition(db, order, "return_to_delivery", actor, actorId, {
    delivery_attempt: order.delivery_attempt + 1,
    assigned_driver_id: null,
    failure_reason: null,
    failed_at: null,
    picked_up_at: null,
    assigned_at: null,
    // The escalation was raised by the failure that has just been handled.
    escalation_status: order.escalated_at ? "resolved" : order.escalation_status,
    escalation_resolved_at: order.escalated_at ? new Date().toISOString() : order.escalation_resolved_at,
    escalation_note: note?.trim() || order.escalation_note,
  }, note);

  const pharmacy = await loadPharmacy(db, order.pharmacy_id);
  await notify(db, "order.status", { phone: order.patient_phone }, {
    orderId: shortId(orderId),
    status: "out for delivery again",
    pharmacyName: pharmacy?.name,
    estimatedTime: pharmacy?.estimated_delivery_time ?? "shortly",
  }, { channels: ["sms"] });
  return updated;
}

/** System: SLA expired without a pharmacy response. Idempotent. */
export async function timeOutOrder(orderId: string, ctx: Ctx = {}) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  if (order.status !== "pending") return order; // already responded — no-op
  let updated = await transition(db, order, "time_out", "system", null, { timed_out_at: new Date().toISOString() });
  updated = await escalate(db, updated);
  const pharmacy = await loadPharmacy(db, order.pharmacy_id);
  // Orders activated before the window was snapshotted have none of their own;
  // the current setting is the closest thing to the truth for them.
  const slaMinutes = order.sla_minutes ?? (await getPlatformSettings(db)).sla_minutes;
  await notify(db, "order.timed_out", adminTarget(), {
    orderId: shortId(orderId),
    pharmacyName: pharmacy?.name,
    patientName: order.patient_name,
    patientPhone: order.patient_phone,
    slaMinutes,
  });
  // The one worth a buzz: nobody did anything, so nobody is going to unless
  // somebody is told.
  await pushToAdmins(db, {
    title: `Order ${shortId(orderId)} not accepted`,
    body: `${pharmacy?.name ?? "The pharmacy"} did not respond within ${slaMinutes} minutes.`,
    url: `/orders/${orderId}`,
  }, { event: "order.timed_out", audience: "admins", orderId });
  return updated;
}

/**
 * A driver moving parcels to another driver is a handover now, not a
 * reassignment: see `./handover.ts`. It is a request the other driver has
 * to accept, because the old one-tap version left a record saying one
 * thing while the bag sat in somebody else's car.
 *
 * Dispatch still moves a delivery outright — that is `reassignDelivery`
 * above, and it carries an authority a driver does not have.
 */

/** Admin escalation handling: mark contacted / resolved with an outcome note. */
export async function updateEscalation(
  orderId: string,
  status: "contacted" | "resolved",
  note: string | null,
  adminId: string,
  ctx: Ctx = {},
) {
  const db = dbOf(ctx);
  const order = await loadOrder(db, orderId);
  if (!order.escalated_at) throw new AppError("This order is not escalated", 409);
  const { data, error } = await db
    .from("orders")
    .update({
      escalation_status: status,
      escalation_note: note,
      escalation_resolved_at: status === "resolved" ? new Date().toISOString() : null,
    })
    .eq("id", orderId)
    .select("*")
    .single();
  if (error) throw error;
  await logEvent(db, order, `escalation_${status}`, null, "admin", adminId, note);
  return data;
}
