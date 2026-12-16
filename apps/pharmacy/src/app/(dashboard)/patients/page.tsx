import { requirePharmacy } from "@getmed/core/auth";
import { listPatients } from "@getmed/core/patients";
import { Alert, PageHeader } from "@getmed/ui";
import { PatientsManager } from "@/components/patients-manager";

export const dynamic = "force-dynamic";

export default async function PatientsPage() {
  const { pharmacy, db } = await requirePharmacy();
  const patients = await listPatients(db, pharmacy.id);

  return (
    <div>
      <PageHeader
        title="Patients"
        description={`${patients.length} ${patients.length === 1 ? "person" : "people"} on file`}
      />
      <Alert tone="info" className="mb-6">
        People you deliver to, so an order for a regular is a dropdown rather than a form. Adding an order for
        somebody new saves them here automatically. This list is yours alone — no other pharmacy can see it.
      </Alert>
      <PatientsManager patients={patients} />
    </div>
  );
}
