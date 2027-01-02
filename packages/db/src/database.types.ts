/**
 * Hand-authored to mirror supabase/migrations/0001_init.sql.
 * Regenerate with `pnpm db:types` once a local/hosted project is available.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Tbl<Row, Insert = Partial<Row>> = {
  Row: Row;
  Insert: Insert;
  Update: Partial<Row>;
  Relationships: [];
};

/** `manager` is dispatch staff: assigns drivers, enters orders for pharmacies. */
export type UserRole = "admin" | "pharmacy" | "driver" | "manager";
export type PharmacyStatus = "pending" | "approved" | "inactive";
export type OrderType = "new" | "transfer" | "otc";
export type OrderStatus =
  | "pending"
  | "accepted"
  | "ready_for_delivery"
  | "assigned"
  | "picked_up"
  | "out_for_delivery"
  | "delivered"
  | "failed"
  | "rejected"
  | "cancelled"
  | "timed_out";
export type EscalationStatus = "open" | "contacted" | "resolved";
export type ConsultationStatus = "new" | "contacted" | "resolved";
export type CallbackWindow = "morning" | "afternoon" | "evening";
export type NotificationChannel = "sms" | "email";
export type FormAppliesTo = "new_order" | "transfer" | "consultation";
export type OtpPurpose = "order" | "consultation";
/** `manual` = the pharmacy typed it in; `staff` = GetMed did, on their behalf. */
export type OrderSource = "online" | "manual" | "staff";
/** Zones 1-4 carry a fixed price; Zone 5 (Remote) is priced per km, per order. */
export type DeliveryZone = "zone1" | "zone2" | "zone3" | "zone4" | "zone5";
/** How an order's zone was decided. */
export type DeliveryPriceSource = "tagged" | "remote" | "manual";

export type ProfileRow = { id: string; role: UserRole; full_name: string | null; created_at: string };

export type PharmacyRow = {
  id: string;
  owner_user_id: string | null;
  slug: string | null;
  status: PharmacyStatus;
  /** False hides an approved pharmacy from search and disables ordering on its public page. */
  listed: boolean;
  name: string | null;
  email: string | null;
  phone: string | null;
  address_line: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  location: unknown | null;
  license_number: string | null;
  license_province: string | null;
  license_college: string | null;
  license_doc_path: string | null;
  pic_name: string | null;
  pic_license_number: string | null;
  hours: Json;
  delivery_radius_km: number | null;
  estimated_delivery_time: string | null;
  offers_delivery: boolean;
  offers_transfer: boolean;
  offers_consultation: boolean;
  accepted_insurance: string[];
  accessibility_notes: string | null;
  logo_path: string | null;
  cover_path: string | null;
  tagline: string | null;
  bio: string | null;
  gallery_paths: string[];
  theme_color: string | null;
  signup_step: number;
  submitted_at: string | null;
  approved_at: string | null;
  rejected_reason: string | null;
  inactive_reason: string | null;
  notify_sms: boolean;
  notify_email: boolean;
  notify_sound: boolean;
  created_at: string;
  updated_at: string;
};

export type PharmacistRow = {
  id: string;
  pharmacy_id: string;
  name: string;
  photo_path: string | null;
  credentials: string | null;
  years_experience: number | null;
  bio: string | null;
  languages: string[];
  is_main: boolean;
  sort_order: number;
  created_at: string;
};

export type PharmacyServiceRow = {
  id: string;
  pharmacy_id: string;
  name: string;
  description: string | null;
  price: number | null;
  duration_minutes: number | null;
  sort_order: number;
  created_at: string;
};

export type IssueRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  active: boolean;
  sort_order: number;
  created_at: string;
};

export type PharmacyIssueRow = { pharmacy_id: string; issue_id: string; price: number | null };

/** Dispatch staff. Deactivated rather than deleted, like a driver. */
/** A delivery as the manager app's board and map need it. */
export type OrderDispatchRow = {
  id: string;
  status: OrderStatus;
  source: OrderSource;
  created_at: string;
  ready_at: string | null;
  assigned_at: string | null;
  picked_up_at: string | null;
  out_for_delivery_at: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  /** delivered_at or failed_at: when it stopped being dispatch's problem. */
  finished_at: string | null;
  pharmacy_id: string;
  pharmacy_name: string | null;
  pharmacy_address: string | null;
  pharmacy_city: string | null;
  pharmacy_phone: string | null;
  pharmacy_lat: number | null;
  pharmacy_lng: number | null;
  patient_name: string;
  patient_phone: string;
  delivery_address_line: string;
  delivery_city: string | null;
  delivery_postal_code: string | null;
  delivery_notes: string | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
  delivery_type: DeliveryZone | null;
  delivery_fee_charged: number | null;
  delivery_attempt: number;
  requires_refrigeration: boolean;
  has_narcotics: boolean;
  cash_to_collect: number | null;
  assigned_driver_id: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  /** What is written on the parcel; null until it is picked up. */
  bag_number: number | null;
  /** The day the pharmacy asked for. Null means as soon as possible. */
  scheduled_for: string | null;
  /** The day this sits on the board. Does not move when a delivery runs late. */
  dispatch_day: string;
  /** The day it was delivered or failed, in the business time zone. */
  finished_day: string | null;
  order_type: OrderType;
  /** The driver must bring the paper prescription back. */
  collect_prescription: boolean;
  /** What an over-the-counter order asked for. */
  otc_items: string | null;
  /** What the pharmacy wants the driver to know at the door. */
  driver_notes: string | null;
};

export type ManagerRow = {
  id: string;
  user_id: string | null;
  name: string;
  phone: string;
  email: string;
  active: boolean;
  created_at: string;
  updated_at: string;
};

export type DriverRow = {
  id: string;
  user_id: string | null;
  name: string;
  phone: string;
  email: string;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_plate: string | null;
  vehicle_color: string | null;
  license_doc_path: string | null;
  insurance_doc_path: string | null;
  active: boolean;
  /** Default start and end of their round; editable per optimization. */
  home_address_line: string | null;
  home_lat: number | null;
  home_lng: number | null;
  created_at: string;
  updated_at: string;
  /** Approximate last known position, reported while the driver app is open. */
  last_lat: number | null;
  last_lng: number | null;
  last_location_at: string | null;
  last_location_accuracy_m: number | null;
};

/** One ordered round per driver per day. */
export type DriverRouteRow = {
  id: string;
  driver_id: string;
  /** The day the round was started. Kept for reading back; not its identity. */
  day: string;
  start_label: string | null;
  start_lat: number | null;
  start_lng: number | null;
  end_label: string | null;
  end_lat: number | null;
  end_lng: number | null;
  /** Whole round, commute included. */
  total_distance_m: number | null;
  total_duration_s: number | null;
  /** First pickup to last drop, in the order being driven now. */
  working_distance_m: number | null;
  working_duration_s: number | null;
  /** The same segment as the solver ordered it. Survives manual reordering. */
  planned_distance_m: number | null;
  planned_duration_s: number | null;
  /** When the driver last dragged a stop; null while the round is as planned. */
  reordered_at: string | null;
  /** When the driver confirmed where they finish. Asked once a day. */
  end_confirmed_at: string | null;
  /** Whether the ordering used road distances or fell back to straight lines. */
  ordered_by: "road" | "straight-line";
  /** The driven line as [lng, lat] pairs. Null when it could not be measured. */
  path: [number, number][] | null;
  optimized_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DriverRouteStopRow = {
  id: string;
  route_id: string;
  /** Null means it is theirs but not in the round. See `excluded`. */
  seq: number | null;
  kind: "pickup" | "delivery" | "waypoint";
  pharmacy_id: string | null;
  order_id: string | null;
  label: string | null;
  address_line: string | null;
  lat: number | null;
  lng: number | null;
  /** Waypoints only; a pickup or delivery reads completion off its order. */
  completed_at: string | null;
  /** Out of this round, still the driver's. Shown under the route for information. */
  excluded: boolean;
  /** Road distance to this stop was far above the straight line to it. */
  misleading_leg: boolean;
  /** Road metres from the previous point in the planned order to this stop. */
  leg_distance_m: number | null;
  /** Driving seconds for that leg, with no time at the stop itself. */
  leg_duration_s: number | null;
  created_at: string;
};

export type PharmacyInvoiceRow = {
  id: string;
  pharmacy_id: string;
  /** Billing month, `YYYY-MM`. */
  period: string;
  paid_at: string | null;
  paid_by: string | null;
  payment_note: string | null;
  /** What was owed when it was marked paid; the charges can still move after. */
  amount_paid: number | null;
  reminder_count: number;
  reminder_last_sent_at: string | null;
  reminder_last_to: string | null;
  created_at: string;
  updated_at: string;
};

/** One row per pharmacy per billing month, aggregated from order_charges. */
export type PharmacyInvoiceMonthRow = {
  pharmacy_id: string;
  period: string;
  delivered_count: number;
  failed_count: number;
  line_count: number;
  total: number;
  first_charge_at: string;
  last_charge_at: string;
};

/** One UTC day of platform activity, from report_daily_metrics(). */
export type ReportDayRow = {
  day: string;
  orders_created: number;
  orders_manual: number;
  orders_delivered: number;
  revenue: number;
  consultations: number;
};

/** One pharmacy's order outcomes over a window, from report_pharmacy_quality(). */
export type ReportPharmacyQualityRow = {
  pharmacy_id: string;
  pharmacy_name: string | null;
  total: number;
  delivered: number;
  rejected: number;
  timed_out: number;
  cancelled: number;
};

/** Charges grouped by delivery type, from report_revenue_by_type(). */
export type ReportRevenueTypeRow = { bucket: string; deliveries: number; revenue: number };

export type OrderRow = {
  /** The day the pharmacy asked for; null means as soon as possible. */
  scheduled_for: string | null;
  /** What an over-the-counter order asked for, in the patient's own words. */
  otc_items: string | null;
  /** The pharmacy already has the prescription, so the upload was not required. */
  prescription_already_sent: boolean;
  /** The driver must bring the paper prescription back. */
  collect_prescription: boolean;
  id: string;
  pharmacy_id: string;
  order_type: OrderType;
  status: OrderStatus;
  source: OrderSource;
  created_by: string | null;
  patient_name: string;
  patient_phone: string;
  patient_dob: string | null;
  delivery_address_line: string;
  delivery_city: string | null;
  delivery_postal_code: string | null;
  delivery_location: unknown | null;
  delivery_notes: string | null;
  /** Driving route pharmacy → patient, computed once and stored. */
  delivery_distance_m: number | null;
  delivery_duration_s: number | null;
  delivery_route_avoids_tolls: boolean | null;
  delivery_route_computed_at: string | null;
  allergies: string | null;
  /** What the pharmacy wants the driver to know at the door; printed on the delivery slip. */
  driver_notes: string | null;
  prescription_file_path: string | null;
  insurance_provider: string | null;
  insurance_member_id: string | null;
  insurance_group_number: string | null;
  insurance_file_path: string | null;
  health_card_number: string | null;
  health_card_version: string | null;
  health_card_file_path: string | null;
  transfer_from_pharmacy_name: string | null;
  transfer_from_phone: string | null;
  transfer_from_fax: string | null;
  transfer_prescription_number: string | null;
  phone_verified_at: string | null;
  consent_given_at: string;
  assigned_driver_id: string | null;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  failure_reason: string | null;
  escalated_at: string | null;
  escalation_status: EscalationStatus | null;
  escalation_note: string | null;
  escalation_resolved_at: string | null;
  reassigned_at: string | null;
  reassigned_by: string | null;
  delivery_type: DeliveryZone | null;
  delivery_type_set_at: string | null;
  /** Response window this order was given, in minutes. Null predates the column. */
  sla_minutes: number | null;
  /** Why GetMed raised this order itself. Set for source = 'staff'. */
  created_reason: string | null;
  /** Written on the parcel: 1..N per driver per day, set at pickup. Not the stop number. */
  bag_number: number | null;
  delivery_price_source: DeliveryPriceSource | null;
  delivery_quote_min: number | null;
  delivery_quote_max: number | null;
  delivery_fee_charged: number | null;
  delivery_attempt: number;
  /** Cold-chain delivery; bills the refrigeration fee in effect for the pharmacy. */
  requires_refrigeration: boolean;
  has_narcotics: boolean;
  /** What the driver collects at the door. Null when nothing is owed. */
  cash_to_collect: number | null;
  accepted_at: string | null;
  ready_at: string | null;
  assigned_at: string | null;
  picked_up_at: string | null;
  /** The pharmacy's saved patient this was ordered for, where there was one. */
  patient_id: string | null;
  /** When the driver set off. picked_up_at is when they took it off the counter. */
  out_for_delivery_at: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  rejected_at: string | null;
  cancelled_at: string | null;
  timed_out_at: string | null;
  created_at: string;
  updated_at: string;
};

export type OrderInsert = Pick<
  OrderRow,
  "pharmacy_id" | "order_type" | "patient_name" | "patient_phone" | "delivery_address_line" | "consent_given_at"
> &
  Partial<OrderRow>;

export type OrderEventRow = {
  id: string;
  order_id: string;
  from_status: OrderStatus | null;
  to_status: OrderStatus | null;
  action: string;
  actor_role: string;
  actor_id: string | null;
  /** Who did it, named when it happened. Null on rows written before 0056. */
  actor_name: string | null;
  /** Who it was done to, where there is one: the driver assigned or offered parcels. */
  subject_name: string | null;
  note: string | null;
  created_at: string;
};

/** A request to move parcels from one driver's car to another's. */
export type HandoverStatus = "pending" | "accepted" | "rejected" | "cancelled";

export type CollectionKind = "cash" | "prescription";

/** One thing a driver was asked to bring back from a door. */
export type CollectionRow = {
  id: string;
  order_id: string;
  pharmacy_id: string;
  driver_id: string;
  held_by: string;
  kind: CollectionKind;
  /** Dollars owed at the door, copied at delivery. Null for a prescription. */
  amount: number | null;
  /** What the driver answered at the door. */
  collected: boolean;
  /** Why not, when they did not. */
  note: string | null;
  collected_at: string;
  return_id: string | null;
  received_at: string | null;
  received_by: string | null;
  disputed_at: string | null;
  dispute_note: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution: string | null;
  created_at: string;
};

/** One walk into one pharmacy with everything the driver is carrying for them. */
export type DriverDeliveryTotalsRow = {
  driver_id: string;
  delivered_all_time: number;
  delivered_this_month: number;
};
export type CollectionHandoverRow = {
  id: string;
  from_driver_id: string;
  to_driver_id: string;
  status: "pending" | "accepted" | "rejected" | "cancelled";
  reason: string | null;
  created_at: string;
  responded_at: string | null;
};
export type CollectionHandoverItemRow = {
  id: string;
  handover_id: string;
  collection_id: string;
  created_at: string;
};
export type CollectionReturnRow = {
  id: string;
  driver_id: string;
  pharmacy_id: string;
  submitted_at: string;
};

export type HandoverRow = {
  id: string;
  from_driver_id: string;
  to_driver_id: string;
  status: HandoverStatus;
  /** Why it was refused, asked for at the moment of refusing. */
  reason: string | null;
  /** Set when someone other than the two drivers ended it. */
  resolved_by: string | null;
  resolved_role: "driver" | "manager" | "admin" | null;
  created_at: string;
  responded_at: string | null;
};

export type HandoverItemRow = {
  id: string;
  handover_id: string;
  order_id: string;
  created_at: string;
};

export type ProofOfDeliveryRow = {
  /** Whether the driver came away with the money. Null when none was owed. */
  collected_cash: boolean | null;
  collected_cash_note: string | null;
  /** Whether they came away with the paper. Null when none was due. */
  collected_prescription: boolean | null;
  collected_prescription_note: string | null;
  id: string;
  order_id: string;
  photo_path: string;
  signature_path: string;
  /** What the driver wrote when handing the order over. */
  note: string | null;
  driver_id: string | null;
  created_at: string;
};

export type OrderChargeKind = "delivery" | "failed_delivery" | "refrigeration";

/** One billable event. A retried order has a row per attempt. */
export type OrderChargeRow = {
  id: string;
  order_id: string;
  pharmacy_id: string;
  kind: OrderChargeKind;
  amount: number;
  delivery_type: DeliveryZone | null;
  attempt: number;
  created_at: string;
};

export type ConsultationRequestRow = {
  id: string;
  pharmacy_id: string;
  issue_id: string | null;
  service_id: string | null;
  pharmacist_id: string | null;
  price_quoted: number | null;
  patient_name: string;
  patient_phone: string;
  description: string | null;
  callback_window: CallbackWindow | null;
  status: ConsultationStatus;
  phone_verified_at: string | null;
  consent_given_at: string;
  pharmacy_note: string | null;
  admin_note: string | null;
  contacted_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
};

export type OtpCodeRow = {
  id: string;
  phone: string;
  purpose: OtpPurpose;
  target_id: string;
  code_hash: string;
  attempts: number;
  expires_at: string;
  consumed_at: string | null;
  ip: string | null;
  created_at: string;
};

export type RateLimitRow = { key: string; count: number; window_start: string };
export type SearchCacheRow = { key: string; payload: Json; expires_at: string };

export type FormFieldConfigRow = {
  field_key: string;
  applies_to: FormAppliesTo;
  label: string;
  required: boolean;
  sort_order: number;
};

export type NotificationTemplateRow = {
  id: string;
  event_type: string;
  channel: NotificationChannel;
  subject: string | null;
  template_text: string;
  enabled: boolean;
  template_editable: boolean;
  updated_at: string;
};

/** One browser that has agreed to receive Web Push, for any role. */
export type PushSubscriptionRow = {
  id: string;
  user_id: string;
  /** The push service URL. Unique: it is what identifies the device. */
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
};

export type OutreachContactRow = {
  id: string;
  token: string;
  pharmacy_name: string;
  contact_email: string | null;
  city: string | null;
  sent_at: string | null;
  pharmacy_id: string | null;
  notes: string | null;
  unsubscribed_at: string | null;
  /** Set when the address is known not to work; blocks sending until cleared. */
  email_failed_at: string | null;
  /** The server's response, or the admin's note. Null unless the mark is set. */
  email_failed_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type OutreachLinkRuleRow = {
  id: string;
  slug: string;
  site: "pharmacy" | "patient";
  path: string;
  appends_rest: boolean;
  label: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type OutreachEmailTemplateRow = {
  id: string;
  name: string;
  subject: string;
  /** HTML with `[pharmacy-name]`-style placeholders the app resolves. */
  body: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

export type OutreachSendRow = {
  id: string;
  contact_id: string;
  /** Null once the template is deleted; `template_name` keeps the record readable. */
  template_id: string | null;
  template_name: string | null;
  to_email: string;
  subject: string;
  status: "sent" | "failed";
  /** Resend, or an ordinary mailbox over SMTP. */
  transport: "resend" | "smtp";
  provider_message_id: string | null;
  error: string | null;
  attachment_count: number;
  created_at: string;
};

export type OutreachTemplateFileRow = {
  id: string;
  template_id: string;
  /** An attachment rides with the message; an image is linked from the body. */
  kind: "attachment" | "image";
  path: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
};

export type OutreachVisitRow = {
  id: string;
  contact_id: string;
  kind: string;
  path: string | null;
  user_agent: string | null;
  ip: string | null;
  likely_bot: boolean;
  created_at: string;
};

export type DeliveryRateCardRow = {
  id: string;
  city: string;
  slug: string;
  published: boolean;
  note: string | null;
  created_at: string;
  updated_at: string;
};

export type DeliveryRateRowRow = {
  id: string;
  card_id: string;
  destination: string;
  price: number;
  sort_order: number;
  created_at: string;
};

/**
 * Somebody a pharmacy delivers to, saved so the next order is not typed
 * again. Scoped to one pharmacy and never shared between them.
 */
export type PatientRow = {
  id: string;
  pharmacy_id: string;
  name: string;
  phone: string;
  dob: string | null;
  /** Where they were last delivered to. The order carries the real address. */
  address_line: string | null;
  city: string | null;
  postal_code: string | null;
  /** From the picked address. Null means text only, and it must be re-picked. */
  lat: number | null;
  lng: number | null;
  /** When they agreed to SMS updates. Null means no consent on file. */
  sms_consent_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Name, phone and the pharmacy are required; everything else is optional on
 * the way in, so a caller that knows only those three does not have to send
 * five nulls to say so.
 */
export type PatientInsert = Pick<PatientRow, "pharmacy_id" | "name" | "phone"> &
  Partial<Omit<PatientRow, "pharmacy_id" | "name" | "phone">>;

/**
 * One push attempt and what became of it. An operational breadcrumb, pruned
 * to a fortnight; never holds the message that was sent.
 */
export type PushLogRow = {
  id: number;
  created_at: string;
  event: string;
  audience: string;
  order_id: string | null;
  recipients: number;
  devices: number;
  delivered: number;
  /** Null when something arrived. Otherwise why nothing did. */
  failure: string | null;
  detail: string | null;
};

export type PushLogInsert = Omit<PushLogRow, "id" | "created_at"> & Partial<Pick<PushLogRow, "created_at">>;

export type PlatformSettingsRow = {
  id: number;
  /** No longer read: superseded by search_result_limit in migration 0025. */
  search_radius_km: number;
  /** How many of the nearest pharmacies patient search returns. */
  search_result_limit: number;
  sla_minutes: number;
  /** Fallback prices used when a pharmacy has no override of its own. */
  default_zone1_fee: number;
  default_zone2_fee: number;
  default_zone3_fee: number;
  default_zone4_fee: number;
  /** Zone 5 is priced per km rather than by a fixed fee. */
  default_remote_per_km: number;
  /** How far above the computed per-km price an admin may go on a Zone 5 order. */
  remote_quote_span: number;
  /** Share of the quoted fee a failed attempt bills. 100 = the full fee. */
  failed_delivery_fee_percent: number;
  /** Added when a delivery has to stay cold. Zero asks the question without pricing it. */
  default_refrigeration_fee: number;
  /** Minutes a pickup stop takes on top of driving to it: parking, queueing, checking bags off. */
  route_pickup_minutes: number;
  /** Minutes a delivery stop takes on top of driving to it. */
  route_delivery_minutes: number;
  /** When the patient site opened. Null means pre-launch: no ordering, no consultations. */
  launched_at: string | null;
  /** Shown on the public homepage before launch. */
  launch_message: string | null;
  updated_at: string;
  /** GetMed's GST/HST registration number, printed on pharmacy invoices. */
  hst_number: string | null;
  /** Subject of the invoice chaser. Placeholders in [square-brackets] fill per pharmacy. */
  invoice_reminder_subject: string | null;
  /** Body of the invoice chaser, plain text. Edited in admin, not in a deploy. */
  invoice_reminder_body: string | null;
};

/** A pharmacy's override of a platform default. Custom is priced per order. */
export type PostalAreaRow = { fsa: string; city: string; province: string; created_at: string };

/** Which zone a pharmacy charges for a postal area. Zone 5 is never tagged. */
export type PharmacyZoneAreaRow = {
  pharmacy_id: string;
  fsa: string;
  zone: Exclude<DeliveryZone, "zone5">;
  created_at: string;
};

/** A pharmacy's own Zone 5 rate. Null = use the platform default. */
export type PharmacyDeliveryConfigRow = {
  pharmacy_id: string;
  remote_per_km: number | null;
  /** This pharmacy's cold-chain fee. Null = use the platform default. */
  refrigeration_fee: number | null;
  updated_at: string;
};

export type PharmacyDeliveryPricingRow = {
  pharmacy_id: string;
  delivery_type: Exclude<DeliveryZone, "zone5">;
  price: number;
  updated_at: string;
};

export type SupportMessageRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string;
  resolved: boolean;
  created_at: string;
};

export type PharmacyPublicRow = {
  id: string;
  slug: string | null;
  name: string | null;
  phone: string | null;
  address_line: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  lat: number | null;
  lng: number | null;
  hours: Json;
  delivery_radius_km: number | null;
  estimated_delivery_time: string | null;
  offers_delivery: boolean;
  offers_transfer: boolean;
  offers_consultation: boolean;
  accepted_insurance: string[];
  accessibility_notes: string | null;
  logo_path: string | null;
  cover_path: string | null;
  tagline: string | null;
  bio: string | null;
  gallery_paths: string[];
  theme_color: string | null;
  listed: boolean;
};

/**
 * Admin projection: carries order metadata, the patient's name, phone and
 * delivery address (needed to route drivers and resolve failed deliveries),
 * and structurally excludes prescription, insurance, health-card and DOB.
 */
export type OrderAdminRow = Pick<
  OrderRow,
  | "id"
  | "pharmacy_id"
  | "order_type"
  | "status"
  | "patient_name"
  | "patient_phone"
  | "delivery_city"
  | "delivery_postal_code"
  | "assigned_driver_id"
  | "rejection_reason"
  | "cancellation_reason"
  | "failure_reason"
  | "escalated_at"
  | "escalation_status"
  | "escalation_note"
  | "escalation_resolved_at"
  | "reassigned_at"
  | "reassigned_by"
  | "delivery_fee_charged"
  | "accepted_at"
  | "ready_at"
  | "assigned_at"
  | "picked_up_at"
  | "delivered_at"
  | "failed_at"
  | "rejected_at"
  | "cancelled_at"
  | "timed_out_at"
  | "created_at"
  | "updated_at"
  | "source"
  | "delivery_type"
  | "delivery_address_line"
  | "delivery_notes"
  | "delivery_distance_m"
  | "delivery_duration_s"
  | "delivery_route_avoids_tolls"
  | "delivery_route_computed_at"
  | "delivery_attempt"
  | "delivery_price_source"
  | "delivery_quote_min"
  | "delivery_quote_max"
  | "requires_refrigeration"
  | "has_narcotics"
  | "cash_to_collect"
  | "collect_prescription"
  | "otc_items"
  | "prescription_already_sent"
  | "out_for_delivery_at"
  | "driver_notes"
>;

export type OrderDriverRow = Pick<
  OrderRow,
  | "id" | "pharmacy_id" | "order_type" | "status" | "patient_name" | "patient_phone"
  | "delivery_address_line" | "delivery_city" | "delivery_postal_code" | "delivery_notes"
  | "assigned_driver_id" | "failure_reason" | "reassigned_at" | "reassigned_by"
  | "assigned_at" | "picked_up_at" | "delivered_at" | "failed_at" | "created_at" | "updated_at"
  | "requires_refrigeration" | "has_narcotics" | "cash_to_collect" | "collect_prescription"
  | "driver_notes"
  | "out_for_delivery_at" | "bag_number"
> & {
  delivery_lat: number | null;
  delivery_lng: number | null;
  pharmacy_name: string | null;
  pharmacy_phone: string | null;
  pharmacy_address_line: string | null;
  pharmacy_city: string | null;
  pharmacy_postal_code: string | null;
  pharmacy_lat: number | null;
  pharmacy_lng: number | null;
};

export type PharmacyNearRow = {
  id: string;
  slug: string | null;
  name: string | null;
  phone: string | null;
  address_line: string | null;
  city: string | null;
  postal_code: string | null;
  lat: number;
  lng: number;
  logo_path: string | null;
  tagline: string | null;
  hours: Json;
  estimated_delivery_time: string | null;
  offers_delivery: boolean;
  offers_transfer: boolean;
  offers_consultation: boolean;
  straight_line_m: number;
};

export type Database = {
  public: {
    Tables: {
      profiles: Tbl<ProfileRow>;
      pharmacies: Tbl<PharmacyRow>;
      pharmacists: Tbl<PharmacistRow, Pick<PharmacistRow, "pharmacy_id" | "name"> & Partial<PharmacistRow>>;
      pharmacy_services: Tbl<PharmacyServiceRow, Pick<PharmacyServiceRow, "pharmacy_id" | "name"> & Partial<PharmacyServiceRow>>;
      issues: Tbl<IssueRow, Pick<IssueRow, "name" | "slug"> & Partial<IssueRow>>;
      pharmacy_issues: Tbl<PharmacyIssueRow, Pick<PharmacyIssueRow, "pharmacy_id" | "issue_id"> & Partial<PharmacyIssueRow>>;
      drivers: Tbl<DriverRow, Pick<DriverRow, "name" | "phone" | "email"> & Partial<DriverRow>>;
      managers: Tbl<ManagerRow, Pick<ManagerRow, "name" | "phone" | "email"> & Partial<ManagerRow>>;
      driver_routes: Tbl<DriverRouteRow, Pick<DriverRouteRow, "driver_id" | "day"> & Partial<DriverRouteRow>>;
      driver_route_stops: Tbl<
        DriverRouteStopRow,
        Pick<DriverRouteStopRow, "route_id" | "kind"> & Partial<DriverRouteStopRow>
      >;
      push_subscriptions: Tbl<
        PushSubscriptionRow,
        Pick<PushSubscriptionRow, "user_id" | "endpoint" | "p256dh" | "auth"> & Partial<PushSubscriptionRow>
      >;
      orders: Tbl<OrderRow, OrderInsert>;
      order_events: Tbl<OrderEventRow, Pick<OrderEventRow, "order_id" | "action" | "actor_role"> & Partial<OrderEventRow>>;
      handovers: Tbl<HandoverRow, Pick<HandoverRow, "from_driver_id" | "to_driver_id"> & Partial<HandoverRow>>;
      handover_items: Tbl<HandoverItemRow, Pick<HandoverItemRow, "handover_id" | "order_id"> & Partial<HandoverItemRow>>;
      collections: Tbl<
        CollectionRow,
        Pick<CollectionRow, "order_id" | "pharmacy_id" | "driver_id" | "kind" | "collected"> & Partial<CollectionRow>
      >;
      collection_handovers: Tbl<
        CollectionHandoverRow,
        Pick<CollectionHandoverRow, "from_driver_id" | "to_driver_id"> & Partial<CollectionHandoverRow>
      >;
      collection_handover_items: Tbl<
        CollectionHandoverItemRow,
        Pick<CollectionHandoverItemRow, "handover_id" | "collection_id"> & Partial<CollectionHandoverItemRow>
      >;
      collection_returns: Tbl<
        CollectionReturnRow,
        Pick<CollectionReturnRow, "driver_id" | "pharmacy_id"> & Partial<CollectionReturnRow>
      >;
      proof_of_delivery: Tbl<ProofOfDeliveryRow, Pick<ProofOfDeliveryRow, "order_id" | "photo_path" | "signature_path"> & Partial<ProofOfDeliveryRow>>;
      order_charges: Tbl<OrderChargeRow, Pick<OrderChargeRow, "order_id" | "pharmacy_id" | "kind" | "amount"> & Partial<OrderChargeRow>>;
      pharmacy_invoices: Tbl<PharmacyInvoiceRow, Pick<PharmacyInvoiceRow, "pharmacy_id" | "period"> & Partial<PharmacyInvoiceRow>>;
      consultation_requests: Tbl<
        ConsultationRequestRow,
        Pick<ConsultationRequestRow, "pharmacy_id" | "patient_name" | "patient_phone" | "consent_given_at"> & Partial<ConsultationRequestRow>
      >;
      otp_codes: Tbl<OtpCodeRow, Pick<OtpCodeRow, "phone" | "purpose" | "target_id" | "code_hash" | "expires_at"> & Partial<OtpCodeRow>>;
      rate_limits: Tbl<RateLimitRow>;
      search_cache: Tbl<SearchCacheRow, SearchCacheRow>;
      form_field_config: Tbl<FormFieldConfigRow>;
      notification_templates: Tbl<NotificationTemplateRow, Pick<NotificationTemplateRow, "event_type" | "channel" | "template_text"> & Partial<NotificationTemplateRow>>;
      patients: Tbl<PatientRow, PatientInsert>;
      push_log: Tbl<PushLogRow, PushLogInsert>;
      platform_settings: Tbl<PlatformSettingsRow>;
      pharmacy_delivery_pricing: Tbl<PharmacyDeliveryPricingRow, PharmacyDeliveryPricingRow>;
      postal_areas: Tbl<PostalAreaRow, Pick<PostalAreaRow, "fsa" | "city"> & Partial<PostalAreaRow>>;
      pharmacy_zone_areas: Tbl<PharmacyZoneAreaRow, Pick<PharmacyZoneAreaRow, "pharmacy_id" | "fsa" | "zone"> & Partial<PharmacyZoneAreaRow>>;
      pharmacy_delivery_config: Tbl<PharmacyDeliveryConfigRow, Pick<PharmacyDeliveryConfigRow, "pharmacy_id"> & Partial<PharmacyDeliveryConfigRow>>;
      support_messages: Tbl<SupportMessageRow, Pick<SupportMessageRow, "name" | "message"> & Partial<SupportMessageRow>>;
      delivery_rate_cards: Tbl<DeliveryRateCardRow, Pick<DeliveryRateCardRow, "city" | "slug"> & Partial<DeliveryRateCardRow>>;
      delivery_rate_rows: Tbl<DeliveryRateRowRow, Pick<DeliveryRateRowRow, "card_id" | "destination" | "price"> & Partial<DeliveryRateRowRow>>;
      outreach_contacts: Tbl<OutreachContactRow, Pick<OutreachContactRow, "token" | "pharmacy_name"> & Partial<OutreachContactRow>>;
      outreach_visits: Tbl<OutreachVisitRow, Pick<OutreachVisitRow, "contact_id"> & Partial<OutreachVisitRow>>;
      outreach_link_rules: Tbl<OutreachLinkRuleRow, Pick<OutreachLinkRuleRow, "slug" | "path" | "label"> & Partial<OutreachLinkRuleRow>>;
      outreach_email_templates: Tbl<OutreachEmailTemplateRow, Pick<OutreachEmailTemplateRow, "name"> & Partial<OutreachEmailTemplateRow>>;
      outreach_sends: Tbl<OutreachSendRow, Pick<OutreachSendRow, "contact_id" | "to_email" | "subject"> & Partial<OutreachSendRow>>;
      outreach_template_files: Tbl<OutreachTemplateFileRow, Pick<OutreachTemplateFileRow, "template_id" | "kind" | "path" | "filename" | "content_type"> & Partial<OutreachTemplateFileRow>>;
    };
    Views: {
      pharmacies_public: { Row: PharmacyPublicRow; Relationships: [] };
      /** One row per delivery with its pickup and driver joined, for dispatch.
       *  Narrower than orders: no prescription file, insurance, health card,
       *  DOB or allergies. */
      orders_dispatch: { Row: OrderDispatchRow; Relationships: [] };
      driver_delivery_totals: { Row: DriverDeliveryTotalsRow; Relationships: [] };
      /** One row per pharmacy that has tagged postal areas, so a list of them
       *  cannot be truncated by the PostgREST row cap. */
      pharmacy_zone_area_counts: { Row: { pharmacy_id: string; tagged: number }; Relationships: [] };
      /** One row per outreach contact that has any visit, for the same reason.
       *  Days are distinct UTC dates, matching `summariseVisits()`. */
      outreach_visit_counts: {
        Row: {
          contact_id: string;
          human_visits: number;
          bot_visits: number;
          human_days: number;
          first_human: string | null;
          last_human: string | null;
        };
        Relationships: [];
      };
      /** One row per pharmacy per billing month, so a month of charges across
       *  every pharmacy cannot be truncated by the PostgREST row cap. */
      pharmacy_invoice_months: { Row: PharmacyInvoiceMonthRow; Relationships: [] };
      /** One row per billing month, for the admin month picker. */
      pharmacy_invoice_periods: { Row: { period: string; pharmacies: number; billed: number }; Relationships: [] };
      /** Pharmacies approved per UTC month, for the admin growth chart. */
      pharmacy_approval_months: { Row: { month: string; approved: number }; Relationships: [] };
      orders_admin: { Row: OrderAdminRow; Relationships: [] };
      orders_driver: { Row: OrderDriverRow; Relationships: [] };
    };
    Functions: {
      pharmacies_near: {
        Args: { p_lat: number; p_lng: number; p_radius_m: number; p_issue_slug?: string | null };
        Returns: PharmacyNearRow[];
      };
      bump_rate_limit: { Args: { p_key: string; p_window_seconds: number }; Returns: number };
      order_route_points: {
        Args: { p_order_id: string };
        Returns: { from_lat: number; from_lng: number; to_lat: number; to_lng: number }[];
      };
      pharmacy_point: { Args: { p_pharmacy_id: string }; Returns: { lat: number; lng: number }[] };
      email_signup_state: {
        Args: { p_email: string };
        Returns: { confirmed_at: string | null; confirmation_sent_at: string | null }[];
      };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      current_role_name: { Args: Record<string, never>; Returns: UserRole };
      owns_pharmacy: { Args: { p_pharmacy_id: string }; Returns: boolean };
      pharmacy_is_approved: { Args: { p_pharmacy_id: string }; Returns: boolean };
      current_driver_id: { Args: Record<string, never>; Returns: string };
      /* Admin reporting rollups, bucketed into Toronto days. Aggregated in
         the database so a window of orders and charges cannot be truncated
         by the PostgREST row cap, and windowed there too because "midnight
         ninety days ago" moves with daylight saving. EXECUTE is granted to
         the service role only. */
      report_daily_metrics: { Args: { p_days: number }; Returns: ReportDayRow[] };
      report_pharmacy_quality: { Args: { p_days: number }; Returns: ReportPharmacyQualityRow[] };
      report_revenue_by_type: { Args: { p_days: number }; Returns: ReportRevenueTypeRow[] };
      report_zone: { Args: Record<string, never>; Returns: string };
      local_zone: { Args: Record<string, never>; Returns: string };
      /* Renumbers one route's stops atomically; the positions swap in
         transit, so the uniqueness is deferred to the commit. */
      reorder_route_stops: { Args: { p_route_id: string; p_stop_ids: string[] }; Returns: number };
      /* Drops push_log rows older than a fortnight. Called from the write path. */
      prune_push_log: { Args: Record<string, never>; Returns: void };
      /** Commits a delivery in one transaction: status, event, proof, collections, charges. */
      deliver_order_atomic: {
        Args: {
          p_order_id: string;
          p_expected_status: OrderStatus;
          p_driver_id: string;
          p_delivered_at: string;
          p_actor_name: string | null;
          p_photo_path: string;
          p_signature_path: string;
          p_note: string | null;
          p_collected_cash: boolean | null;
          p_collected_cash_note: string | null;
          p_collected_prescription: boolean | null;
          p_collected_prescription_note: string | null;
          p_collections: unknown;
          p_charges: unknown;
        };
        Returns: OrderRow;
      };
    };
    Enums: {
      user_role: UserRole;
      pharmacy_status: PharmacyStatus;
      order_type: OrderType;
      order_status: OrderStatus;
      handover_status: HandoverStatus;
      escalation_status: EscalationStatus;
      consultation_status: ConsultationStatus;
      callback_window: CallbackWindow;
      notification_channel: NotificationChannel;
      form_applies_to: FormAppliesTo;
      otp_purpose: OtpPurpose;
      order_source: OrderSource;
      delivery_type: DeliveryZone;
    };
    CompositeTypes: Record<string, never>;
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
export type TablesInsert<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Update"];
export type Enums<T extends keyof Database["public"]["Enums"]> = Database["public"]["Enums"][T];
