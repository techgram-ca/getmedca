import { requireAdmin } from "@getmed/core/auth";
import { listAllPatients, ADMIN_PATIENT_LIMIT } from "@getmed/core/patients";
import { Alert, PageHeader } from "@getmed/ui";
import { AdminPatients } from "@/components/admin-patients";

export const dynamic = "force-dynamic";

export default async function AdminPatientsPage({
  searchParams,
}: {
  searchParams: Promise<{ pharmacy?: string; q?: string }>;
}) {
  const sp = await searchParams;
  const { db } = await requireAdmin();
  // Fetched whole and unfiltered. The filter in the URL seeds the controls
  // below; it is not a query, because everything the page can show is
  // already here and filtering it again on the server would be a round trip
  // to arrive at a subset of what the browser is holding.
  const { rows, truncated } = await listAllPatients(db);

  return (
    <div>
      <PageHeader title="Patients" description={`${rows.length}${truncated ? "+" : ""} on file`} />
      <Alert tone="info" className="mb-6">
        Read-only. Each list belongs to the pharmacy that built it — patients are added by the counter when an order
        is placed, and only that pharmacy can change or remove them. The same person at two pharmacies is two
        records, which is deliberate: neither can see the other&#39;s.
      </Alert>
      {truncated ? (
        <Alert tone="warning" className="mb-6">
          Showing the {ADMIN_PATIENT_LIMIT.toLocaleString("en-CA")} most recent. Anyone added before those is not on
          this page and searching will not find them — tell an engineer if you need to reach that far back.
        </Alert>
      ) : null}
      <AdminPatients rows={rows} pharmacyId={sp.pharmacy ?? ""} search={sp.q ?? ""} />
    </div>
  );
}
