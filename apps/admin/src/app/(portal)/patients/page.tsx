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
  const [{ rows, truncated }, { data: pharmacies }] = await Promise.all([
    listAllPatients(db, { pharmacyId: sp.pharmacy || undefined, search: sp.q }),
    db.from("pharmacies").select("id, name").order("name"),
  ]);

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
          Showing the {ADMIN_PATIENT_LIMIT} most recent. Narrow by pharmacy or search to see the rest.
        </Alert>
      ) : null}
      <AdminPatients
        rows={rows}
        pharmacies={pharmacies ?? []}
        pharmacyId={sp.pharmacy ?? ""}
        search={sp.q ?? ""}
      />
    </div>
  );
}
