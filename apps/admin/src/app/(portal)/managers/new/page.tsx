import { PageHeader } from "@getmed/ui";
import { ManagerForm } from "@/components/manager-form";

export default function NewManagerPage() {
  return (
    <div className="max-w-2xl">
      <PageHeader
        title="New manager"
        description="Creates the dispatcher's login for manager.getmed.ca. They can assign drivers and enter orders for pharmacies, but not change pricing, settings or approvals."
      />
      <ManagerForm />
    </div>
  );
}
