import type { ServiceClient } from "@getmed/db/service";
import type { OrderEventRow, OrderRow, OrderStatus } from "@getmed/db/types";
import { statusLabel } from "../format";

/**
 * The order's history, written so it can be read back as sentences.
 *
 * `actor_id` is a uuid that points at a different table depending on the
 * role beside it, so until now a timeline could only say the role: "assign
 * driver · by manager", which names neither the dispatcher who did it nor
 * the driver it went to. The name is resolved once, here, and stored on the
 * row — an audit record has to keep reading correctly after a driver is
 * renamed or deactivated, and a timeline otherwise costs one lookup a line.
 */

export type EventActorRole = "pharmacy" | "admin" | "driver" | "system" | "manager" | "patient";

/** Who did it, by the table their id actually lives in. */
export async function actorNameFor(
  db: ServiceClient,
  role: string,
  actorId: string | null | undefined,
): Promise<string | null> {
  if (!actorId) return null;
  try {
    if (role === "driver") {
      const { data } = await db.from("drivers").select("name").eq("id", actorId).maybeSingle();
      return data?.name ?? null;
    }
    if (role === "pharmacy") {
      const { data } = await db.from("pharmacies").select("name").eq("id", actorId).maybeSingle();
      return data?.name ?? null;
    }
    if (role === "manager" || role === "admin") {
      // Both are auth users, so both are named on the profile.
      const { data } = await db.from("profiles").select("full_name").eq("id", actorId).maybeSingle();
      return data?.full_name ?? null;
    }
  } catch {
    // A name is worth having and never worth failing a transition over.
  }
  return null;
}

export type LogEventInput = {
  action: string;
  to?: OrderStatus | null;
  actorRole: string;
  actorId?: string | null;
  /** Pass it when it is already in hand; otherwise it is looked up. */
  actorName?: string | null;
  /** Who it was done to, where there is one: the driver assigned or offered parcels. */
  subjectName?: string | null;
  note?: string | null;
};

export async function logOrderEvent(
  db: ServiceClient,
  order: Pick<OrderRow, "id" | "status">,
  input: LogEventInput,
): Promise<void> {
  const actorName =
    input.actorName !== undefined ? input.actorName : await actorNameFor(db, input.actorRole, input.actorId);
  await db.from("order_events").insert({
    order_id: order.id,
    from_status: order.status,
    to_status: input.to ?? null,
    action: input.action,
    actor_role: input.actorRole,
    actor_id: input.actorId ?? null,
    actor_name: actorName,
    subject_name: input.subjectName ?? null,
    note: input.note ?? null,
  });
}

// ---------------------------------------------------------------------
// Reading it back
// ---------------------------------------------------------------------

export type OrderEventLike = Pick<
  OrderEventRow,
  "action" | "actor_role" | "actor_id" | "actor_name" | "subject_name" | "to_status" | "note"
>;

/**
 * How the person is named in the sentence.
 *
 * A dispatcher is named plainly — they are a colleague, and "by Dan Mercer"
 * is how the office would say it. An admin is marked as one, because "only
 * if admin assigns can say by admin" is the distinction that matters when
 * reading back who reached into a round. Where no name was recorded (every
 * row written before this existed) it falls back to the role.
 */
function who(e: OrderEventLike): string {
  const name = e.actor_name?.trim();
  switch (e.actor_role) {
    case "driver":
      return name ? `driver ${name}` : "the driver";
    case "manager":
      return name || "dispatch";
    case "admin":
      return name ? `${name} (admin)` : "admin";
    case "pharmacy":
      return name || "the pharmacy";
    case "patient":
      return "the patient";
    case "system":
      return "GetMed";
    default:
      return name || e.actor_role;
  }
}

/** The driver (or other person) the event was done to. */
function toWhom(e: OrderEventLike, fallback: string): string {
  return e.subject_name?.trim() || fallback;
}

/**
 * One line of the order's history, as a person would say it.
 *
 * Shared by the admin, manager and pharmacy timelines, so all three read
 * the same about the same event.
 */
export function describeEvent(e: OrderEventLike): string {
  switch (e.action) {
    case "create":
      return `Order placed by ${who(e)}`;
    case "create_manual":
      return `Order entered by ${who(e)}`;
    case "create_staff":
      return `Order raised by ${who(e)} on the pharmacy's behalf`;
    case "accept":
      return `Accepted by ${who(e)}`;
    case "reject":
      return `Rejected by ${who(e)}`;
    case "mark_ready":
      return `Marked ready for a driver by ${who(e)}`;
    case "assign_driver":
      return `Assigned to ${toWhom(e, "a driver")} by ${who(e)}`;
    case "unassign_driver":
      return `Driver taken off by ${who(e)}`;
    case "pick_up":
      return `Picked up by ${who(e)}`;
    case "start_delivery":
      return `Out for delivery with ${who(e)}`;
    case "deliver":
      return `Delivered by ${who(e)}`;
    case "fail":
      return `Delivery failed — ${who(e)}`;
    case "cancel":
      return `Cancelled by ${who(e)}`;
    case "time_out":
      return "Not accepted in time";
    case "return_to_delivery":
      return `Sent out again by ${who(e)}`;
    case "reassign":
      return `Moved to ${toWhom(e, "another driver")} by ${who(e)}`;
    case "handover_requested":
      return `Handover to ${toWhom(e, "another driver")} raised by ${who(e)}`;
    case "handover_accepted":
      return `Handover accepted by ${who(e)}`;
    case "handover_rejected":
      return `Handover rejected by ${who(e)}`;
    case "handover_cancelled":
      return `Handover to ${toWhom(e, "another driver")} cancelled by ${who(e)}`;
    case "set_delivery_zone":
      return `Delivery zone set by ${who(e)}`;
    default: {
      const label = e.action.replace(/_/g, " ");
      const sentence = label.charAt(0).toUpperCase() + label.slice(1);
      return `${sentence}${e.to_status ? ` → ${statusLabel(e.to_status)}` : ""} by ${who(e)}`;
    }
  }
}
