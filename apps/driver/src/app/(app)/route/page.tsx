import { requireDriver } from "@getmed/core/auth";
import { loadDriverRoute, planCandidates, routeServiceTimes, serviceSecondsFor } from "@getmed/core/routing";
import { RouteView } from "@/components/route-view";

export const dynamic = "force-dynamic";

export default async function RoutePage() {
  const { driver, db } = await requireDriver();
  const [view, service, candidates] = await Promise.all([
    loadDriverRoute(db, driver.id),
    routeServiceTimes(db),
    planCandidates(db, driver.id),
  ]);

  // How much of the estimate is standing still. Shown because "the time
  // looks wrong" is almost always this and nothing on the screen said so:
  // the figure is driving plus a few minutes a stop, and across a round
  // the few minutes are the larger surprise.
  const atStops = view.stops
    .filter((st) => st.seq != null)
    .reduce((n, st) => n + serviceSecondsFor(st.kind, service), 0);

  return (
    <RouteView
      homeLabel={driver.home_address_line}
      homeLat={driver.home_lat}
      homeLng={driver.home_lng}
      unplaceable={view.unplaceable}
      pending={view.pending}
      done={view.done}
      planItems={candidates.map((c) => ({
        stopKey: c.key,
        kind: c.kind,
        label: c.label,
        addressLine: c.addressLine,
        parcelCount: c.parcelCount,
        bagNumber: c.bagNumber,
        pharmacyName: c.pharmacyName,
        pharmacyId: c.pharmacyId,
        status: c.status,
        excluded: c.excluded,
        isNew: c.isNew,
      }))}
      // Meeting points the driver has already added and not yet driven to.
      planPoints={view.stops
        .filter((s) => s.kind === "waypoint")
        .map((s) => ({ id: s.id, label: s.label, addressLine: s.addressLine }))}
      route={{
        endLabel: view.route.end_label,
        endLat: view.route.end_lat,
        endLng: view.route.end_lng,
        endConfirmed: view.route.end_confirmed_at != null,
        distanceM: view.route.working_distance_m,
        durationS: view.route.working_duration_s,
        plannedDistanceM: view.route.planned_distance_m,
        plannedDurationS: view.route.planned_duration_s,
        orderedBy: view.route.ordered_by,
        optimizedAt: view.route.optimized_at,
        reorderedAt: view.route.reordered_at,
        serviceS: atStops,
      }}
      stops={view.stops.map((s) => ({
        id: s.id,
        seq: s.seq,
        kind: s.kind,
        label: s.label,
        addressLine: s.addressLine,
        lat: s.lat,
        lng: s.lng,
        excluded: s.excluded,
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
