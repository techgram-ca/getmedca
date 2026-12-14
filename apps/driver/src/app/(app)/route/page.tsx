import { requireDriver } from "@getmed/core/auth";
import { loadDriverRoute } from "@getmed/core/routing";
import { RouteView } from "@/components/route-view";

export const dynamic = "force-dynamic";

export default async function RoutePage() {
  const { driver, db } = await requireDriver();
  const view = await loadDriverRoute(db, driver.id);

  return (
    <RouteView
      homeLabel={driver.home_address_line}
      homeLat={driver.home_lat}
      homeLng={driver.home_lng}
      unplaceable={view.unplaceable}
      pending={view.pending}
      route={{
        startLabel: view.route.start_label,
        endLabel: view.route.end_label,
        endConfirmed: view.route.end_confirmed_at != null,
        distanceM: view.route.working_distance_m,
        durationS: view.route.working_duration_s,
        plannedDistanceM: view.route.planned_distance_m,
        plannedDurationS: view.route.planned_duration_s,
        orderedBy: view.route.ordered_by,
        optimizedAt: view.route.optimized_at,
        reorderedAt: view.route.reordered_at,
      }}
      stops={view.stops.map((s) => ({
        id: s.id,
        seq: s.seq,
        kind: s.kind,
        label: s.label,
        addressLine: s.addressLine,
        lat: s.lat,
        lng: s.lng,
        excludedReason: s.excludedReason,
        completedAt: s.completedAt,
        orderId: s.orderId,
        bagNumber: s.bagNumber,
        patientName: s.patientName,
        parcelCount: s.parcelCount,
        misleadingLeg: s.misleadingLeg,
        handling: s.handling,
      }))}
    />
  );
}
